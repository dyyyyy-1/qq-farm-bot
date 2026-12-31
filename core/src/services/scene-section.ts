export {};

/**
 * 场景独占轮询锁（防风控）。
 *
 * 用户 2026-12-31 明确要求：农场 / 牧场 / 餐厅的轮询不能同时，否则可能被风控。
 * 牧场 `ranch/transport.ts:inScene` 会 `loginGameScene(2)` 把全局场景切到牧场、结束再切回；
 * 农场/好友轮询、餐厅轮询共用同一条 WebSocket；必须串行，不能并发。
 *
 * 语义：
 * - `runInSceneSession(scene, run)`：同一时刻只允许一个场景会话活跃；
 * - 已在 `scene` 会话内（嵌套）直接执行，不重复拿锁；
 * - 已在其它场景会话内调用 -> 立即抛 SCENE_BUSY（不得跨场景嵌套）；
 * - 没有会话 -> 排队等待；等待超过 waitTimeoutMs -> 返回 { skipped: true }（本轮不执行）；
 * - 超时后该排队者直接退出，绝不执行任务。
 */

const { AsyncLocalStorage } = require('node:async_hooks');

type Scene = 'farm' | 'friend' | 'ranch' | 'restaurant';

const holder = new AsyncLocalStorage();

let busyScene: Scene | null = null;
let busySince = 0;
let tail: Promise<void> = Promise.resolve();

const DEFAULT_WAIT_TIMEOUT_MS = 120 * 1000;

function currentScene(): Scene | null {
    return holder.getStore()?.scene || null;
}

function isBusy(): boolean {
    return busyScene !== null;
}

function status() {
    return { scene: busyScene, since: busySince };
}

class SceneBusyError extends Error {
    code: string;
    constructor(scene: Scene, holderScene: Scene | null) {
        super(`场景轮询互斥：${scene} 需要等待 ${holderScene || '其它场景'} 完成`);
        this.name = 'SceneBusyError';
        this.code = 'SCENE_BUSY';
    }
}

function createDeferred() {
    let resolve: () => void;
    const promise = new Promise<void>(r => { resolve = r; });
    return { promise, resolve: resolve! };
}

async function runInSceneSession<T>(
    scene: Scene,
    run: () => T | Promise<T>,
    options: { waitTimeoutMs?: number } = {},
): Promise<T | { skipped: true, reason: string }> {
    const active = currentScene();
    if (active === scene) return run();
    if (active !== null) throw new SceneBusyError(scene, active);

    const waitTimeoutMs = Number(options.waitTimeoutMs) > 0 ? Number(options.waitTimeoutMs) : DEFAULT_WAIT_TIMEOUT_MS;

    // 排队链：本会话的前驱是上一个会话的结束信号；超时放弃时也要 resolve myDone 放行后面的等待者。
    const myDone = createDeferred();
    const prev = tail;
    tail = myDone.promise;
    // 等前驱结束（或超时）；前驱结束后才拿锁。
    const prevEnded = prev.then(() => 'ok' as const);
    let timer: any = null;
    const timeout = new Promise<'timeout'>(resolve => {
        timer = setTimeout(() => resolve('timeout'), waitTimeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
    });
    const first = await Promise.race([prevEnded, timeout]);
    if (timer) clearTimeout(timer);
    if (first === 'timeout') {
        // 放弃排队：立即放行后面的等待者，自己绝不执行任务。
        myDone.resolve();
        return { skipped: true as const, reason: `${scene} 等待场景轮询锁超时（${waitTimeoutMs}ms）` };
    }

    busyScene = scene;
    busySince = Date.now();
    try {
        return await holder.run({ scene }, run);
    } finally {
        busyScene = null;
        busySince = 0;
        myDone.resolve();
    }
}

module.exports = {
    runInSceneSession,
    currentScene,
    isBusy,
    status,
    SCENE_BUSY: 'SCENE_BUSY',
};
