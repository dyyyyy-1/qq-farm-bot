export {};

/**
 * QQ 餐厅后台自动动作。
 *
 * 与牧场 automation.ts 同构：由 worker 的统一调度按 nextCheckAt 触发一次 run()，
 * 每次 run 只做「读一次状态 → 按开关执行动作 → 汇总日志」。
 * 开关来自账号自动化配置（config/restaurant-automation.ts），默认全部关闭。
 */

const { getAutomation } = require('../../models/store');
const { isRestaurantActionActive } = require('../../config/restaurant-automation');
const { log } = require('../../utils/utils');
const transport = require('./transport');

// 两次巡查的最小间隔（失败退避另算）
const MIN_GAP_MS = 30_000;
// 失败退避上限
const MAX_BACKOFF_MS = 30 * 60_000;

let nextCheckAt = 0;
let retryAt = 0;
let lastRunAt = 0;
let lastError = '';
// 最近一次补货成功的时间（供诊断/测试观察）
let lastRestockAt = 0;

function getLastRestockAt(): number { return lastRestockAt; }
function noteRestockAt(ts: number): void { lastRestockAt = ts; }

function getConfig(automation: any) {
    const minutes = Math.floor(Number(automation?.restaurant_check_minutes));
    return {
        intervalMs: (Number.isFinite(minutes) && minutes >= 5 ? minutes : 10) * 60_000,
        autoRestock: isRestaurantActionActive(automation, 'restock'),
        autoCheckout: isRestaurantActionActive(automation, 'checkout'),
    };
}

/** 是否还有需要跑的自动动作（未开任何开关时调度器不必唤醒）。 */
function isEnabled(automation: any = getAutomation()): boolean {
    const cfg = getConfig(automation);
    return cfg.autoRestock || cfg.autoCheckout;
}

function getRoutineState() {
    const cfg = getConfig(getAutomation());
    return {
        enabled: cfg.autoRestock || cfg.autoCheckout,
        intervalMs: cfg.intervalMs,
        nextCheckAt: Math.max(nextCheckAt, retryAt),
        lastRunAt,
        lastError,
    };
}

/** 下一次可运行时间：未开任何开关返回 Infinity；首次为 0（立刻可跑）。 */
function nextRunAt(automation: any = getAutomation()): number {
    if (!isEnabled(automation)) return Infinity;
    const now = Date.now();
    if (retryAt > now) return retryAt;
    return Math.max(nextCheckAt, lastRunAt + MIN_GAP_MS);
}

/** 收到餐厅相关通知（业务预测/员工变动/红点）时，把下次检查提前到现在，但不突破最小间隔。 */
function requestCheck(): void {
    nextCheckAt = 0;
}

/** 配置变更（开关/间隔）后重排。 */
function resetSchedule(): void {
    nextCheckAt = 0;
    retryAt = 0;
}

async function run(options: { canContinue?: () => boolean } = {}): Promise<void> {
    const automation = getAutomation();
    const cfg = getConfig(automation);
    if (!cfg.autoRestock && !cfg.autoCheckout) return;
    if (!transport.hasRestaurantPermission()) return;
    if (options.canContinue && !options.canContinue()) return;

    const startedAt = Date.now();
    log('餐厅', '餐厅自动巡查开始', { module: 'restaurant', event: 'restaurant_automation', result: 'start' });
    try {
        const actions = require('./actions');
        const results: any[] = [];

        if (cfg.autoRestock) {
            const r = await actions.restock();
            results.push(r);
        }
        if (cfg.autoCheckout) {
            const c = await actions.checkout({}, true);
            results.push(c);
        }

        const restocked = results[0]?.restocked || 0;
        const accepted = results[1]?.accepted?.length || 0;
        const receipts = results[1]?.receipts?.length || 0;
        log('餐厅', `餐厅自动巡查完成：补货 ${restocked} 槽，接单 ${accepted}，收银 ${receipts}`, {
            module: 'restaurant', event: 'restaurant_automation', result: 'ok', restocked, accepted, receipts,
        });
        lastRunAt = startedAt;
        lastError = '';
        nextCheckAt = startedAt + cfg.intervalMs;
        retryAt = 0;
    } catch (err: any) {
        lastRunAt = startedAt;
        lastError = String(err?.message || err);
        retryAt = startedAt + Math.min(MAX_BACKOFF_MS, Math.max(cfg.intervalMs, 60_000));
        log('餐厅', `餐厅自动巡查失败：${lastError}`, { module: 'restaurant', event: 'restaurant_automation', result: 'error' });
    }
}

module.exports = {
    run,
    getRoutineState,
    isEnabled,
    nextRunAt,
    requestCheck,
    resetSchedule,
    noteRestockAt,
    getLastRestockAt,
};
