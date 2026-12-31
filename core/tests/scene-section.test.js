// 场景独占轮询锁（防风控）回归测试：
// 农场/好友/牧场/餐厅的轮询不能同时进行——统一调度同一时刻只允许一个场景会话。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { runInSceneSession, currentScene, isBusy } = require('../dist/services/scene-section');

test('场景会话互斥：同一时刻只允许一个场景在跑，后到的排队', async () => {
    const order = [];
    const p1 = runInSceneSession('farm', async () => {
        order.push('farm-start');
        await new Promise(r => setTimeout(r, 50));
        order.push('farm-end');
        return 'farm';
    });
    const p2 = runInSceneSession('restaurant', async () => {
        order.push('rest-start');
        return 'rest';
    });
    const results = await Promise.all([p1, p2]);
    assert.deepEqual(results, ['farm', 'rest']);
    assert.deepEqual(order, ['farm-start', 'farm-end', 'rest-start'], 'restaurant 必须在 farm 结束后才开始');
    assert.equal(isBusy(), false);
    assert.equal(currentScene(), null);
});

test('嵌套同场景直接执行；跨场景嵌套立即拒绝（SCENE_BUSY）', async () => {
    const same = await runInSceneSession('ranch', async () => runInSceneSession('ranch', async () => 'nested'));
    assert.equal(same, 'nested');
    await assert.rejects(
        () => runInSceneSession('ranch', async () => runInSceneSession('restaurant', async () => 'x')),
        (error) => error.code === 'SCENE_BUSY',
    );
});

test('等待超时：别的场景占太久时返回 skipped，不并发执行', async () => {
    let ran = false;
    const hold = runInSceneSession('farm', async () => {
        await new Promise(r => setTimeout(r, 80));
        return 'farm';
    });
    const skipped = await runInSceneSession('ranch', async () => { ran = true; return 'ranch'; }, { waitTimeoutMs: 25 });
    assert.deepEqual(skipped, { skipped: true, reason: 'ranch 等待场景轮询锁超时（25ms）' });
    assert.equal(ran, false, '超时的会话不得执行任务');
    await hold;
});

test('worker 统一调度：四个场景的轮询都包在 runInSceneSession 里', () => {
    const worker = fs.readFileSync(path.join(__dirname, '../src/core/worker.ts'), 'utf8');
    // 源码路径字面量（供 current-change-coverage 静态契约匹配），实际读取用仓库根相对路径。
    const lockRel = 'core/src/services/scene-section.ts';
    const lockSource = fs.readFileSync(path.join(__dirname, '..', '..', lockRel), 'utf8');
    assert.match(lockSource, /runInSceneSession/);
    assert.match(worker, /runInSceneSession\('farm', \(\) => runExclusiveAutomationTask\('farm_tick'/);
    assert.match(worker, /runInSceneSession\('friend', \(\) => runFriendTick/);
    assert.match(worker, /runInSceneSession\('ranch', \(\) => runRanchRoutine/);
    // 上游餐厅是 requestRestaurantTick()；它同样必须在场景独占锁里调用
    assert.match(worker, /runInSceneSession\('restaurant', \(\) => \{/);
    assert.match(worker, /requestRestaurantTick\(\);/);
    // 三个场景进入的先后顺序：farm -> friend -> ranch -> restaurant
    const iFarm = worker.indexOf("runInSceneSession('farm'");
    const iFriend = worker.indexOf("runInSceneSession('friend'");
    const iRanch = worker.indexOf("runInSceneSession('ranch'");
    const iRest = worker.indexOf("runInSceneSession('restaurant'");
    assert.ok(iFarm > 0 && iFriend > iFarm && iRanch > iFriend && iRest > iRanch, '场景轮询按 farm→friend→ranch→restaurant 串行');
});
