export {};

/**
 * QQ 餐厅写操作：补货、结账（接单/加速/收银）、驱赶偷师客人、打扫好友餐厅。
 *
 * 协议字段号来自 2026-12-28 官方客户端静态生成代码与同日实机抓包
 * （session-1798441169428 中 RestockDish / ProcessOrders / EvictLearner / CleanTrash 的请求与回包）。
 * 所有写操作都先读一次服务端状态做前置校验（不信任前端传来的数量/状态），
 * 再在 restaurant 串行锁内发送，避免和面板刷新、自动补货互相打脸。
 */

const transport = require('./transport');
const model = require('./model');
const describe = require('./describe');
const { error, num, dishSlotDto, itemDto } = model;

const RESTOCK_MAX_COUNT = 100000;
// 最近一次布局写操作时间（诊断用）
let lastLayoutActionAt = 0;

function positiveInt(value: any, fallback = 0): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseSlotId(value: any): number {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n <= 0) throw error('INVALID_ARGUMENT', '菜品槽位无效');
    return n;
}

function findSlot(state: any, slotId: number) {
    const slots = state?.restaurant?.dishSlots || {};
    return [...(slots.mainSlots || []), ...(slots.sideSlots || [])].find((s: any) => s.slotId === slotId) || null;
}

function restockPlan(state: any, raw: any, dishIdFilter?: number) {
    const slots = [
        ...(state?.restaurant?.dishSlots?.mainSlots || []),
        ...(state?.restaurant?.dishSlots?.sideSlots || []),
    ].filter((s: any) => s.unlocked && s.dishId > 0 && s.capacity > 0 && s.remaining < s.capacity);
    return slots
        .filter((s: any) => !dishIdFilter || s.dishId === dishIdFilter)
        .map((s: any) => {
            const need = Math.max(0, s.capacity - s.remaining);
            const count = Math.min(need, RESTOCK_MAX_COUNT);
            return {
                slotId: s.slotId,
                dishId: s.dishId,
                current: s.remaining,
                capacity: s.capacity,
                count,
                slotType: s.slotType,
                dishName: dishName(s.dishId),
                dishImage: describe.dish(s.dishId).image,
            };
        })
        .filter((p: any) => p.count > 0);
}

function dishName(dishId: number): string {
    return require('./describe').dish(dishId).name || `菜品${dishId}`;
}

/** 补货预览：返回每个可补货槽位的建议数量（补到容量上限）。 */
async function previewRestock(input: any = {}) {
    const dishId = input.dishId ? positiveInt(input.dishId) : 0;
    // 懒加载避免与 index.ts 的循环依赖（index 在末尾展开 actions）。
    const state = await require('./index').getRestaurantState();
    return {
        serverTime: state.serverTime,
        items: restockPlan(state, state.restaurant, dishId),
    };
}

/**
 * 补货。input: { slotId?, dishId?, count? }
 * - 指定 slotId：只补该槽位，count 缺省时补到容量上限，超过剩余容量会被拒绝（不能多补）。
 * - 不指定 slotId：对所有「已解锁、有菜、未满」的槽位各补一次到容量上限。
 */
async function restock(input: any = {}) {
    const wantSlotId = input.slotId !== undefined && input.slotId !== null && input.slotId !== '' ? parseSlotId(input.slotId) : 0;
    const wantDishId = input.dishId ? positiveInt(input.dishId) : 0;
    return transport.inRestaurant(async () => {
        const stateReply = await transport.rpc('restaurant');
        const state = { restaurant: model.restaurantDto(stateReply?.restaurant || stateReply) };
        let plans = restockPlan(state, null, wantDishId);
        if (wantSlotId) {
            plans = plans.filter((p: any) => p.slotId === wantSlotId);
            if (!plans.length) throw error('RESTAURANT_NO_RESTOCK', '该菜品槽位已满或未上架，无需补货');
        }
        if (!plans.length) return { results: [], restocked: 0, items: [], message: '没有需要补货的菜品槽位' };
        if (input.count !== undefined && input.count !== null && input.count !== '') {
            const count = Math.floor(Number(input.count));
            if (!Number.isFinite(count) || count <= 0) throw error('INVALID_ARGUMENT', '补货数量无效');
            if (!wantSlotId || plans.length > 1) throw error('INVALID_ARGUMENT', '请指定一个菜品槽位后再指定数量');
            const plan = plans[0];
            if (count > plan.capacity - plan.current) throw error('RESTAURANT_RESTOCK_EXCEED', `补货数量超过槽位剩余容量（最多 ${plan.capacity - plan.current}）`);
            plans = [{ ...plan, count }];
        }
        const results: any[] = [];
        const items: any[] = [];
        const slots: any[] = [];
        for (const plan of plans) {
            const reply = await transport.rpc('restockDish', {
                slot: { slot_id: String(plan.slotId), dish_id: String(plan.dishId), count: String(plan.count) },
            }, true);
            for (const raw of reply?.slots || []) slots.push(dishSlotDto(raw));
            results.push({ slotId: plan.slotId, dishId: plan.dishId, dishName: plan.dishName, dishImage: plan.dishImage, count: plan.count, ok: true });
            try { require('./automation').noteRestockAt(Date.now()); } catch {}
        }
        return { results, restocked: results.length, slots, items, message: `已补货 ${results.length} 个槽位` };
    });
}

/** 预结账 / 结账：返回服务端当前可结账订单（checkoutAtMs <= 服务端时间），由调用方决定是否发 ProcessOrders。 */
async function checkout(input: any = {}, execute = true) {
    const nowSec = model.getServerTimeSec();
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('restaurant');
        const state = model.restaurantDto(reply?.restaurant || reply);
        const nowMs = nowSec * 1000;
        const due = (state.openOrders || []).filter((o: any) => o.checkoutAtMs > 0 && o.checkoutAtMs <= nowMs);
        const soon = (state.openOrders || []).filter((o: any) => o.checkoutAtMs > nowMs);
        const result: any = {
            serverTime: nowSec,
            due: due.map(orderBrief),
            soon: soon.slice(0, 20).map(orderBrief),
            openOrders: (state.openOrders || []).length,
        };
        if (!execute) return result;
        if (!due.length) return { ...result, processed: false, accepted: [], receipts: [], message: '没有到期的订单' };
        // 抓包中一次 ProcessOrders 只带一个订单；这里按同样粒度逐单提交，时间戳用请求时的毫秒时间。
        const accepted: any[] = [];
        const rejected: any[] = [];
        const receipts: any[] = [];
        const checkouts: any[] = [];
        let slots: any = null;
        for (const order of due) {
            const r = await transport.rpc('processOrders', {
                orders: [{ place_id: String(order.placeId), client_order_id: String(order.clientOrderId) }],
                timestamp: String(Date.now()),
            }, true);
            for (const a of r?.accepted_orders || []) {
                const main = describe.dish(num(a.main_dish_id));
                const side = describe.dish(num(a.side_dish_id));
                accepted.push({ orderId: num(a.order_id), placeId: num(a.place_id), mainDishId: num(a.main_dish_id), mainDishName: main.name, sideDishId: num(a.side_dish_id), sideDishName: side.name, checkoutAtMs: num(a.checkout_at_ms) });
            }
            for (const x of r?.rejected_orders || []) rejected.push({ placeId: num(x.place_id), reason: num(x.reason), clientOrderId: num(x.client_order_id) });
            for (const c of r?.receipts || []) receipts.push({ orderId: num(c.order_id), placeId: num(c.place_id), mainDishId: num(c.main_dish_id), mainDishName: describe.dish(num(c.main_dish_id)).name, sideDishId: num(c.side_dish_id), sideDishName: describe.dish(num(c.side_dish_id)).name, coin: num(c.coin), exp: num(c.exp) });
            for (const x of r?.rejected_checkouts || []) checkouts.push({ orderId: num(x.order_id), reason: num(x.reason), retryAfterMs: num(x.retry_after_ms) });
            if (r?.dish_slots) slots = { mainSlots: (r.dish_slots.main_slot || []).map(dishSlotDto), sideSlots: (r.dish_slots.side_slot || []).map(dishSlotDto) };
            if ((r?.rejected_orders || []).length || (r?.rejected_checkouts || []).length) break;
        }
        return { ...result, processed: true, accepted, rejected, receipts, rejectedCheckouts: checkouts, dishSlots: slots };
    });
}

function orderBrief(o: any) {
    return {
        orderId: o.orderId,
        placeId: o.placeId,
        clientOrderId: o.clientOrderId,
        mainDishId: o.mainDishId,
        sideDishId: o.sideDishId,
        checkoutAtMs: o.checkoutAtMs,
    };
}

/** 驱逐家中偷师客人：先 PreviewEvictLearner 拿 preview_token，再 EvictLearner。 */
async function previewEvictLearner(input: any = {}) {
    const learnerGid = positiveInt(input.learnerGid);
    const dispatchId = positiveInt(input.dispatchId);
    if (!learnerGid || !dispatchId) throw error('INVALID_ARGUMENT', '缺少偷师客人或派遣编号');
    return transport.inRestaurant(async () => {
        const preview = await transport.rpc('previewEvictLearner', { learner_gid: String(learnerGid), dispatch_id: String(dispatchId) });
        return {
            learnerGid,
            dispatchId,
            previewToken: String(preview?.preview_token || ''),
            protectionRemainSec: num(preview?.protection_remain_sec),
        };
    });
}

async function evictLearner(input: any = {}) {
    const plan = await previewEvictLearner(input);
    if (!plan.previewToken) throw error('RESTAURANT_EVICT_FAILED', '服务端未返回驱逐凭证，可能已不可驱逐');
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('evictLearner', {
            learner_gid: String(plan.learnerGid),
            dispatch_id: String(plan.dispatchId),
            preview_token: plan.previewToken,
        }, true);
        return {
            learnerGid: plan.learnerGid,
            dispatchId: plan.dispatchId,
            billedLearner: !!reply?.billed_learner,
            learnedSec: num(reply?.learned_sec),
        };
    });
}

/** 打扫好友餐厅的垃圾（CleanTrash host_gid）。 */
async function cleanTrash(input: any = {}) {
    const gid = String(input.hostGid ?? input.gid ?? '').trim();
    if (!/^\d+$/.test(gid) || gid === '0') throw error('INVALID_GID', '好友 GID 无效');
    return transport.inRestaurant(async () => {
        const view = await transport.rpc('visitorView', { host_gid: gid });
        const social = model.socialViewDto(view?.restaurant?.social);
        if (!social.trashes.length) throw error('RESTAURANT_NO_TRASH', '好友餐厅没有可打扫的垃圾');
        if (social.canCleanTrash === false) throw error('RESTAURANT_CLEAN_LIMIT', '当前不可打扫（今日次数可能已用完）');
        const reply = await transport.rpc('cleanTrash', { host_gid: gid }, true);
        return {
            hostGid: gid,
            cleanedCount: num(reply?.cleaned_count),
            rewards: (reply?.rewards || []).map(itemDto),
        };
    });
}

/** 偷吃好友餐厅菜品（MoochDish host_gid）。 */
async function moochDish(input: any = {}) {
    const gid = String(input.hostGid ?? input.gid ?? '').trim();
    if (!/^\d+$/.test(gid) || gid === '0') throw error('INVALID_GID', '好友 GID 无效');
    return transport.inRestaurant(async () => {
        const view = await transport.rpc('visitorView', { host_gid: gid });
        const social = model.socialViewDto(view?.restaurant?.social);
        if (social.moochStatus && social.moochStatus.canMooch === false) throw error('RESTAURANT_MOOCH_LIMIT', '当前不可偷吃（今日次数可能已用完）');
        const reply = await transport.rpc('moochDish', { host_gid: gid }, true);
        return {
            hostGid: gid,
            coin: num(reply?.coin),
            exp: num(reply?.exp),
            dishes: (reply?.dishes || []).map((d: any) => ({
                dishId: num(d.dish_id ?? d.dishId),
                dishName: dishName(num(d.dish_id ?? d.dishId)),
                dishImage: describe.dish(num(d.dish_id ?? d.dishId)).image,
                count: num(d.count ?? d.num ?? 1),
            })),
        };
    });
}

/**
 * action ∈ restock / checkout / evictLearner / cleanTrash / moochDish
 * - restock: { slotId?, dishId?, count? }
 * - checkout: { }
 * - evictLearner: { learnerGid, dispatchId }
 * - cleanTrash / moochDish: { hostGid }
 * 每次写操作完成后通知餐厅自动巡查重排（数据已变，不再等下一个周期补货/结账）。
 */
async function operateRestaurantAction(action: string, input: any = {}) {
    let result: any;
    switch (action) {
        case 'restock': result = await restock(input); break;
        case 'checkout': result = await checkout(input, true); break;
        case 'evictLearner': result = await evictLearner(input); break;
        case 'cleanTrash': result = await cleanTrash(input); break;
        case 'moochDish': result = await moochDish(input); break;
        case 'moveFurniture': result = await moveFurniture(input); break;
        case 'expandLayout': result = await expandLayout(input); break;
        case 'upgradeFurniture': result = await upgradeFurniture(input); break;
        case 'switchLayout': result = await switchLayout(input); break;
        case 'renameLayout': result = await renameLayout(input); break;
        default: throw error('INVALID_ACTION', '不支持的餐厅操作');
    }
    try { require('./automation').requestCheck(); } catch {}
    return result;
}

// ============ P0-4 布局编辑 / 保存 ============

/**
 * 把编辑器里的「单个家具移动/旋转」转换成 LayoutChange 的 updated 项。
 * 字段：PlacedFurniture{instance_id, item_id, placement{zone_id, position_x, position_y, direction}, skin{skin_id}}
 */
function placedFurnitureOf(f: any) {
    const placement = f.placement ? {
        zone_id: String(num(f.placement.zoneId ?? f.placement.zone_id)),
        position_x: String(num(f.placement.positionX ?? f.placement.position_x)),
        position_y: String(num(f.placement.positionY ?? f.placement.position_y)),
        direction: num(f.placement.direction),
    } : null;
    return {
        instance_id: String(num(f.instanceId ?? f.instance_id)),
        item_id: String(num(f.itemId ?? f.item_id)),
        placement,
        skin: f.skin ? { skin_id: String(num(f.skin.skinId ?? f.skin.skin_id)) } : null,
    };
}

/** 校验一次布局移动：坐标在室内裁剪框内、朝向合法（directionMask 4bit）。 */
function validatePlacement(furniture: any, placement: any, indoor: any) {
    const grid = require('../../config/restaurant-config').getFurnitureGrid(num(furniture.itemId ?? furniture.item_id));
    // 坐标必须是整数：先用 Number 判整数（num() 会把 1.5 截成 0，不能当整数校验）
    const rawX = Number(placement.positionX ?? placement.position_x);
    const rawY = Number(placement.positionY ?? placement.position_y);
    if (!Number.isInteger(rawX) || !Number.isInteger(rawY)) throw error('INVALID_PLACEMENT', '坐标必须是整数');
    const x = rawX;
    const y = rawY;
    const direction = num(placement.direction);
    if (indoor && (x < indoor.x || y < indoor.y || x + (grid?.width || 1) > indoor.x + indoor.cols || y + (grid?.height || 1) > indoor.y + indoor.rows))
        throw error('OUT_OF_INDOOR', `位置 (${x},${y}) 超出餐厅室内范围`);
    const mask = grid?.directionMask ?? 15;
    if (direction < 0 || direction > 15 || ((mask >> direction) & 1) === 0)
        throw error('INVALID_DIRECTION', '该家具不支持这个朝向');
    const zoneId = num(placement.zoneId ?? placement.zone_id);
    const zone = require('../../config/restaurant-config').getZone(zoneId);
    if (zoneId && !zone) throw error('INVALID_ZONE', `区域 ${zoneId} 不存在`);
    return { x, y, direction, zoneId };
}

/**
 * 移动/旋转一个家具：
 * 1. 读当前布局 → 找到该实例 → 校验 → 组装 updated；
 * 2. PreviewSaveLayout 拿 before/after 总分（after < before 直接拒绝，避免手滑降分）；
 * 3. SaveLayout 提交（服务端是最终校验）。
 * input: { instanceId, positionX, positionY, direction?, zoneId? }
 */
async function moveFurniture(input: any = {}) {
    const instanceId = positiveInt(input.instanceId, 0);
    if (!instanceId) throw error('INVALID_ARGUMENT', '缺少家具实例编号');
    const target = {
        positionX: input.positionX, positionY: input.positionY,
        direction: input.direction, zoneId: input.zoneId,
    };
    return transport.inRestaurant(async () => {
        const current = await transport.rpc('layout', {});
        const layout = model.layoutDto(current?.layout);
        const furniture = (layout?.furnitures || []).find((f: any) => f.instanceId === instanceId);
        if (!furniture || !furniture.placement) throw error('RESTAURANT_FURNITURE_NOT_FOUND', '找不到该家具实例或它尚未摆放');
        const indoor = indoorBoundsFromMap();
        validatePlacement(furniture, target, indoor);
        const moved = {
            ...(furniture as any),
            placement: {
                zoneId: target.zoneId ?? furniture.placement.zoneId,
                positionX: target.positionX, positionY: target.positionY,
                direction: target.direction ?? furniture.placement.direction,
            },
        };
        const change = { updated: [placedFurnitureOf(moved)] };
        const layoutId = String(layout.layoutId || 0);
        const preview = await transport.rpc('previewSaveLayout', { layout_id: layoutId, change });
        const sp = preview?.score_preview || preview?.scorePreview || {};
        const before = num(sp.before_total ?? sp.beforeTotal);
        const after = num(sp.after_total ?? sp.afterTotal);
        if (before && after && after < before) {
            throw error('RESTAURANT_SCORE_DOWN', `这次移动会让装修度从 ${before} 降到 ${after}，已取消（如确需请先确认）`);
        }
        const saved = await transport.rpc('saveLayout', { layout_id: layoutId, change, name: layout.name || '' }, true);
        lastLayoutActionAt = Date.now();
        try { require('./automation').requestCheck(); } catch {}
        return {
            layout: model.layoutDto(saved?.layout),
            preview: { beforeTotal: before, afterTotal: after, beforeBuildLevel: num(sp.before_build_level), afterBuildLevel: num(sp.after_build_level) },
            moved: { instanceId, ...moved.placement },
        };
    });
}

/** 室内裁剪框（与 getLayoutDetail 的 indoorBounds 同源）。 */
function indoorBoundsFromMap() {
    const map = require('../../config/restaurant-config').getMapConfig();
    const segs = String(map?.zones || '').split(';').filter(Boolean).map((s: string) => s.split(':').map(Number));
    const indoorIds = new Set([101, 102, 103, 105, 106, 107]);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of segs) {
        if (!indoorIds.has(s[0])) continue;
        minX = Math.min(minX, s[2]); minY = Math.min(minY, s[3]);
        maxX = Math.max(maxX, s[2] + s[4]); maxY = Math.max(maxY, s[3] + s[5]);
    }
    return Number.isFinite(minX) ? { x: minX, y: minY, cols: maxX - minX, rows: maxY - minY } : null;
}

// ============ P0-5 扩容 / 家具升级 ============

/** 扩容：ExpandLayout{x_cells, y_cells}。价格字段协议里没有（未确认），所以只按服务端结果返回。 */
async function expandLayout(input: any = {}) {
    const xCells = positiveInt(input.xCells, 0);
    const yCells = positiveInt(input.yCells, 0);
    if (!xCells && !yCells) throw error('INVALID_ARGUMENT', '请指定要扩容的格数');
    if (xCells > 50 || yCells > 50) throw error('INVALID_ARGUMENT', '单次扩容格数过大');
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('expandLayout', { x_cells: String(xCells), y_cells: String(yCells) }, true);
        lastLayoutActionAt = Date.now();
        return {
            layout: model.layoutDto(reply?.layout),
            expansion: model.expansionDto(reply?.expansion),
            scoreChange: reply?.score_change ? { before: model.scoreDto(reply.score_change.before), after: model.scoreDto(reply.score_change.after) } : null,
        };
    });
}

/**
 * 家具升级：UpgradeFurniture{instance_id}。
 * 先校验实例存在、已摆放；再用 RSTRestaurantFurnitureLevelNeed 判断是否满足等级/数量/材料（尽力而为提示；
 * 最终由服务端拒绝兜底）。
 */
async function upgradeFurniture(input: any = {}) {
    const instanceId = positiveInt(input.instanceId, 0);
    if (!instanceId) throw error('INVALID_ARGUMENT', '缺少家具实例编号');
    return transport.inRestaurant(async () => {
        const current = await transport.rpc('layout', {});
        const layout = model.layoutDto(current?.layout);
        const furniture = (layout?.furnitures || []).find((f: any) => f.instanceId === instanceId);
        if (!furniture) throw error('RESTAURANT_FURNITURE_NOT_FOUND', '找不到该家具实例');
        const cfg = require('../../config/restaurant-config');
        const grid = cfg.getFurnitureGrid(furniture.itemId);
        const nextLevel = (furniture.level || 1) + 1;
        const need = (require('../../gameConfig/restaurant/RestaurantConfig.json').furnitureLevelNeed || [])
            .find((r: any) => r.furniture_type === grid?.type && num(r.level) === nextLevel);
        const reply = await transport.rpc('upgradeFurniture', { instance_id: String(instanceId) }, true);
        lastLayoutActionAt = Date.now();
        return {
            furniture: reply?.furniture ? model.furnitureDto(reply.furniture) : null,
            scoreChange: reply?.score_change ? { before: model.scoreDto(reply.score_change.before), after: model.scoreDto(reply.score_change.after) } : null,
            nextLevel,
            levelNeed: need ? { count: num(need.count), cond: need.cond || '', itemsNeed: need.items_need || '' } : null,
        };
    });
}

/** 切换布局：SwitchLayout{layout_id}。 */
async function switchLayout(input: any = {}) {
    const layoutId = positiveInt(input.layoutId, 0);
    if (!layoutId) throw error('INVALID_ARGUMENT', '缺少布局编号');
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('switchLayout', { layout_id: String(layoutId) }, true);
        return { layout: model.layoutDto(reply?.layout) };
    });
}

/** 布局改名：RenameLayout{layout_id, name}。 */
async function renameLayout(input: any = {}) {
    const layoutId = positiveInt(input.layoutId, 0);
    const name = String(input.name || '').trim();
    if (!layoutId || !name) throw error('INVALID_ARGUMENT', '缺少布局编号或名称');
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('renameLayout', { layout_id: String(layoutId), name }, true);
        return { layout: model.layoutDto(reply?.layout) };
    });
}

module.exports = {
    operateRestaurantAction,
    indoorBoundsFromMap,
    previewRestock,
    restock,
    checkout,
    previewEvictLearner,
    evictLearner,
    cleanTrash,
    moochDish,
    moveFurniture,
    expandLayout,
    upgradeFurniture,
    switchLayout,
    renameLayout,
};
