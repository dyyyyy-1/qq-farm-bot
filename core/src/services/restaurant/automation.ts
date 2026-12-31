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
        autoLayout: isRestaurantActionActive(automation, 'layout'),
    };
}

/** 是否还有需要跑的自动动作（未开任何开关时调度器不必唤醒）。 */
function isEnabled(automation: any = getAutomation()): boolean {
    const cfg = getConfig(automation);
    return cfg.autoRestock || cfg.autoCheckout || cfg.autoLayout;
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
        if (cfg.autoLayout) {
            try { results.push(await autoLayout()); } catch (e: any) { results.push({ placed: 0, skipped: [e?.message || String(e)] }); }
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

/**
 * P0-6 自动布置（保守）：把「已拥有但未摆放」且装修度 score > 0 的家具，按 Greedy 放到室内空位。
 * 只做 added（新摆放），不改已有布局；每轮最多放 3 件，失败不重试（下一轮由服务端状态再说）。
 * 开关：restaurant_auto_layout（默认关）。
 */
async function autoLayout(): Promise<{ placed: number; skipped: string[] }> {
    const actions = require('./actions');
    const rc = require('../../config/restaurant-config');
    const layoutReply = await transport.rpc('layout', {});
    const model = require('./model');
    const layout = model.layoutDto(layoutReply?.layout);
    const inventory = await transport.rpc('buildInventory');
    const furnitures = (inventory?.furnitures || []).map((f: any) => model.furnitureDto(f));
    const unplaced = furnitures.filter((f: any) => !f.placement && (rc.getFurnitureGrid(f.itemId)?.score || 0) > 0);
    if (!unplaced.length) return { placed: 0, skipped: ['没有已拥有未摆放且带分的家具'] };
    // 室内占用：已摆放家具的矩形集合 + 区域边界
    const indoor = actions.indoorBoundsFromMap ? actions.indoorBoundsFromMap() : null;
    if (!indoor) return { placed: 0, skipped: ['缺少室内边界'] };
    const occupied = new Set<string>();
    for (const f of layout.furnitures || []) {
        if (!f.placement) continue;
        const g = rc.getFurnitureGrid(f.itemId);
        const w = g?.width || 1; const h = g?.height || 1;
        for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) occupied.add(`${f.placement.positionX + dx},${f.placement.positionY + dy}`);
    }
    let placed = 0; const skipped: string[] = [];
    for (const f of unplaced.slice(0, 3)) {
        const g = rc.getFurnitureGrid(f.itemId);
        const w = g?.width || 1; const h = g?.height || 1;
        let spot: any = null;
        for (let y = indoor.y; y + h <= indoor.y + indoor.rows && !spot; y++) {
            for (let x = indoor.x; x + w <= indoor.x + indoor.cols && !spot; x++) {
                let free = true;
                for (let dx = 0; dx < w && free; dx++) for (let dy = 0; dy < h && free; dy++) {
                    if (occupied.has(`${x + dx},${y + dy}`)) free = false;
                }
                if (free) spot = { x, y };
            }
        }
        if (!spot) { skipped.push(`没有足够空位放 ${f.name || f.itemId}`); continue; }
        try {
            // 通过统一入口走同一套校验（SaveLayout 是服务端最终校验）
            await moveFurnitureByOp(f, spot, indoor, layout.layoutId);
            for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) occupied.add(`${spot.x + dx},${spot.y + dy}`);
            placed++;
        } catch (e: any) { skipped.push(`${f.name || f.itemId} 放置失败: ${e?.message || e}`); }
    }
    return { placed, skipped };
}

/** 求某格所属的室内区域（按 map.zones 段：zoneId:layer:x:y:cols:rows）。取第一个覆盖该格且 indoor 的段。 */
function zoneIdAt(x: number, y: number): number {
    const map = require('../../config/restaurant-config').getMapConfig();
    const indoor = new Set([101, 102, 103, 105, 106, 107]);
    const segs = String(map?.zones || '').split(';').filter(Boolean).map((s: string) => s.split(':').map(Number));
    // 先找覆盖该格且 indoo 的段；否则退回 floor 层段（墙/学艺区）
    for (const s of segs) {
        if (!indoor.has(s[0])) continue;
        if (x >= s[2] && x < s[2] + s[4] && y >= s[3] && y < s[3] + s[5]) return s[0];
    }
    return 0;
}

async function moveFurnitureByOp(furniture: any, spot: any, indoor: any, layoutId: number) {
    // 自动布置只走 added（新摆放）的 LayoutChange；直接复用 transport，
    // 与服务端 SaveLayout 同一入口；不调用 moveFurniture（那个是 updated 已有实例）。
    const zoneId = zoneIdAt(spot.x, spot.y);
    const placed = {
        instance_id: String(furniture.instanceId), item_id: String(furniture.itemId),
        placement: { zone_id: String(zoneId), position_x: String(spot.x), position_y: String(spot.y), direction: 0 },
        skin: furniture.skin ? { skin_id: String(furniture.skin.skinId) } : null,
    };
    const preview = await transport.rpc('previewSaveLayout', { layout_id: String(layoutId), change: { added: [placed] } });
    const sp = preview?.score_preview || preview?.scorePreview || {};
    const before = Number(sp.before_total ?? 0); const after = Number(sp.after_total ?? 0);
    if (before && after && after < before) throw new Error('摆放会降分，已取消');
    await transport.rpc('saveLayout', { layout_id: String(layoutId), change: { added: [placed] }, name: '' }, true);
}

module.exports = {
    autoLayout,
    run,
    getRoutineState,
    isEnabled,
    nextRunAt,
    requestCheck,
    resetSchedule,
    noteRestockAt,
    getLastRestockAt,
};
