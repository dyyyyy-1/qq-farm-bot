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
        default: throw error('INVALID_ACTION', '不支持的餐厅操作');
    }
    try { require('./automation').requestCheck(); } catch {}
    return result;
}

module.exports = {
    operateRestaurantAction,
    previewRestock,
    restock,
    checkout,
    previewEvictLearner,
    evictLearner,
    cleanTrash,
    moochDish,
};
