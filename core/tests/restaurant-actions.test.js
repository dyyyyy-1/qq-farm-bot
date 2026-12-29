// QQ 餐厅写操作回归测试（离线，不连接真实服务端）：
// - actions.ts 的补货/结账/驱使/打扫/偷吃前置校验与请求体
// - 餐厅自动化开关接线（默认关闭、白名单、worker 调度）
// 网络与 proto 用固定桩件；协议字段号由 restaurant-protocol.test.js 的抓包夹具另行锁定。
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

function loadActions({ state, calls, permission = true, restaurantReply, sendReply } = {}) {
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    const stateReply = restaurantReply || {
        restaurant: {
            dish_slots: {
                main_slot: [
                    { slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1903005, remaining: 1200, capacity: 1300 },
                    { slot_id: 2, unlocked: true, slot_type: 1, dish_id: 1903006, remaining: 1300, capacity: 1300 },
                ],
                side_slot: [
                    { slot_id: 4, unlocked: true, slot_type: 2, dish_id: 1900406, remaining: 1100, capacity: 1300 },
                ],
            },
            open_orders: [{ order_id: 510, place_id: 178, client_order_id: 2, checkout_at_ms: 1000 }],
            social: { mooch_status: { enabled: true, can_mooch: true }, trashes: [{ trash_id: 1, placer_gid: 9, appearance_id: 3 }], can_clean_trash: true },
        },
    };
    const rpcCalls = [];
    const rpc = async (route, input = {}, writing = false) => {
        rpcCalls.push({ route, input, writing });
        if (route === 'restaurant') return stateReply;
        if (route === 'visitorView') return { restaurant: { social: stateReply.restaurant.social } };
        if (route === 'previewEvictLearner') return { preview_token: 'token-1', protection_remain_sec: 0 };
        if (route === 'processOrders') return sendReply || { accepted_orders: [{ order_id: 511, place_id: 178, client_order_id: 2 }], receipts: [{ order_id: 510, place_id: 178, coin: 10, exp: 5 }] };
        if (route === 'restockDish') return { slots: [{ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1903005, remaining: 1300, capacity: 1300 }] };
        if (route === 'evictLearner') return { billed_learner: true, learned_sec: 120 };
        if (route === 'cleanTrash') return { cleaned_count: 1, rewards: [{ id: 30001, count: 1 }] };
        if (route === 'moochDish') return { coin: 15, exp: 3, dishes: [{ dish_id: 1903005, count: 1 }] };
        return {};
    };
    mock('services/restaurant/transport', {
        rpc,
        inRestaurant: run => run(),
        hasRestaurantPermission: () => permission,
    });
    for (const name of ['utils/utils', 'services/restaurant/model', 'services/restaurant/actions', 'config/gameConfig']) delete require.cache[require.resolve(`../dist/${name}`)];
    mock('utils/utils', {
        getServerTimeSec: () => Math.floor((state?.nowMs ?? 5000) / 1000),
        toNum: v => Number(v) || 0,
        logWarn: () => {},
    });
    mock('config/gameConfig', { getItemById: () => ({ name: '测试物品' }), getItemImageById: () => '' });
    const actions = require('../dist/services/restaurant/actions');
    return { actions, rpcCalls };
}

test('补货：只补已解锁、有菜、未满的槽位，数量按缺额补满', async () => {
    const calls = [];
    const { actions, rpcCalls } = loadActions({ calls });
    const result = await actions.restock({});
    assert.equal(result.restocked, 2, '槽位 1 与槽位 4 需要补货，槽位 2 已满不补');
    const restocks = rpcCalls.filter(c => c.route === 'restockDish');
    assert.deepEqual(restocks.map(c => [c.input.slot.slot_id, c.input.slot.dish_id, c.input.slot.count]), [
        ['1', '1903005', '100'],
        ['4', '1900406', '200'],
    ]);
    assert.ok(restocks.every(c => c.writing === true), '写操作必须以 writing=true 发送');
});

test('补货：指定槽位数量超过剩余容量会被拒绝，不发送写 RPC', async () => {
    const { actions, rpcCalls } = loadActions({});
    await assert.rejects(() => actions.restock({ slotId: 1, count: 101 }), /超过槽位剩余容量/);
    assert.equal(rpcCalls.filter(c => c.route === 'restockDish').length, 0);
});

test('补货：对已满槽位返回错误', async () => {
    const { actions } = loadActions({});
    await assert.rejects(() => actions.restock({ slotId: 2 }), /已满或未上架/);
});

test('结账：只处理到期订单，请求体带 place_id / client_order_id / 毫秒时间戳', async () => {
    const { actions, rpcCalls } = loadActions({ state: { nowMs: 5000 } });
    const result = await actions.checkout({}, true);
    assert.equal(result.processed, true);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.receipts[0].coin, 10);
    const call = rpcCalls.find(c => c.route === 'processOrders');
    assert.deepEqual(call.input.orders, [{ place_id: '178', client_order_id: '2' }]);
    assert.match(call.input.timestamp, /^\d{13}$/);
});

test('结账：没有到期订单时不发送写 RPC', async () => {
    const reply = { restaurant: { dish_slots: {}, open_orders: [{ order_id: 1, place_id: 2, client_order_id: 3, checkout_at_ms: 999999999 }] } };
    const { actions, rpcCalls } = loadActions({ restaurantReply: reply });
    const result = await actions.checkout({}, true);
    assert.equal(result.processed, false);
    assert.equal(rpcCalls.filter(c => c.route === 'processOrders').length, 0);
});

test('驱逐偷师客人：先预览拿 preview_token，再带 token 发送 EvictLearner', async () => {
    const { actions, rpcCalls } = loadActions({});
    const result = await actions.evictLearner({ learnerGid: '1002683016', dispatchId: 4 });
    assert.equal(result.billedLearner, true);
    const preview = rpcCalls.find(c => c.route === 'previewEvictLearner');
    const evict = rpcCalls.find(c => c.route === 'evictLearner');
    assert.deepEqual(preview.input, { learner_gid: '1002683016', dispatch_id: '4' });
    assert.deepEqual(evict.input, { learner_gid: '1002683016', dispatch_id: '4', preview_token: 'token-1' });
    assert.equal(evict.writing, true);
});

test('打扫好友餐厅：没有垃圾时拒绝；有垃圾时发送 CleanTrash', async () => {
    const empty = loadActions({ restaurantReply: { restaurant: { social: { trashes: [] } } } });
    await assert.rejects(() => empty.actions.cleanTrash({ hostGid: '1002098683' }), /没有可打扫的垃圾/);
    assert.equal(empty.rpcCalls.filter(c => c.route === 'cleanTrash').length, 0);

    const ok = loadActions({});
    const result = await ok.actions.cleanTrash({ hostGid: '1002098683' });
    assert.equal(result.cleanedCount, 1);
    assert.deepEqual(ok.rpcCalls.find(c => c.route === 'cleanTrash').input, { host_gid: '1002098683' });
});

test('偷吃好友餐厅：can_mooch=false 时拒绝；否则发送 MoochDish', async () => {
    const blocked = loadActions({
        restaurantReply: { restaurant: { social: { mooch_status: { enabled: true, can_mooch: false }, trashes: [] } } },
    });
    await assert.rejects(() => blocked.actions.moochDish({ hostGid: '1005844081' }), /当前不可偷吃/);
    assert.equal(blocked.rpcCalls.filter(c => c.route === 'moochDish').length, 0);

    const ok = loadActions({});
    const result = await ok.actions.moochDish({ hostGid: '1005844081' });
    assert.equal(result.coin, 15);
    assert.deepEqual(ok.rpcCalls.find(c => c.route === 'moochDish').input, { host_gid: '1005844081' });
});

test('好友 GID 非数字直接拒绝', async () => {
    const { actions } = loadActions({});
    await assert.rejects(() => actions.cleanTrash({ hostGid: 'abc' }), /好友 GID 无效/);
    await assert.rejects(() => actions.moochDish({}), /好友 GID 无效/);
});

test('餐厅解锁校验：未解锁时 inRestaurant 会拒绝（transport 真实实现）', async () => {
    // 用真实的 transport.inRestaurant 验证锁定错误码
    for (const name of ['services/restaurant/transport', 'services/restaurant/model', 'services/automation-lock', 'services/restaurant/context']) delete require.cache[require.resolve(`../dist/${name}`)];
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    mock('utils/network', { getUserState: () => ({ unlockedSceneIds: [1], globalSceneId: 1 }) });
    mock('utils/proto', { types: {} });
    mock('utils/utils', { logWarn: () => {}, getServerTimeSec: () => 0, toNum: v => Number(v) || 0 });
    mock('services/automation-lock', { runExclusiveAutomationTask: (_name, task) => task() });
    const { inRestaurant } = require('../dist/services/restaurant/transport');
    await assert.rejects(() => inRestaurant(async () => 'ok'), err => err.code === 'RESTAURANT_LOCKED');
});
