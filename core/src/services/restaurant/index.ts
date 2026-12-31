export {};

/**
 * QQ 餐厅只读巡查入口。
 *
 * 第一批只读分组（与游戏内餐厅主界面一致）：
 * - 餐厅：主状态（等级/经验/菜品槽余量/订单/社交/营业预测）
 * - 菜谱：全部菜品研发进度（含菜系、阈值设置）
 * - 工作：员工总览、雇佣记录、偷师派遣、家中学习中的客人
 * - 仓库：家具库存、布局套装、布局详情、装饰积分
 *
 * 本文件不发送任何写操作 RPC（补货/换菜/回收/研发/接单/偷吃/打扫/驱逐均未开放）。
 */

const { toNum } = require('../../utils/utils');
const transport = require('./transport');
const model = require('./model');
const describe = require('./describe');
const restaurantConfig = require('../../config/restaurant-config');

/** 餐厅主状态 + 社交（可附带好友视图） */
async function getRestaurantState() {
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('restaurant');
        return {
            serverTime: model.getServerTimeSec(),
            restaurant: model.restaurantDto(reply?.restaurant || reply),
        };
    });
}

/** 好友餐厅只读视图（GetRestaurantVisitorView） */
async function getRestaurantVisitorView(hostGid: string | number) {
    const gid = String(hostGid || '').trim();
    if (!/^\d+$/.test(gid) || gid === '0') throw model.error('INVALID_GID', '好友 GID 无效');
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('visitorView', { host_gid: gid });
        const r = reply?.restaurant || {};
        return {
            serverTime: model.getServerTimeSec(),
            brief: r.brief ? {
                name: String(r.brief.name || ''),
                level: model.num(r.brief.level),
                exp: model.num(r.brief.exp),
                cuisineId: model.num(r.brief.cuisine_id ?? r.brief.cuisineId),
                buildLevel: model.num(r.brief.build_level ?? r.brief.buildLevel),
                buildScore: model.num(r.brief.build_score ?? r.brief.buildScore),
                coin: model.num(r.brief.coin),
            } : null,
            staffs: (r.staffs || []).map(model.staffDto),
            dishSlots: {
                mainSlots: (r.dishSlots?.mainSlot || r.dish_slots?.main_slot || []).map(model.dishSlotDto),
                sideSlots: (r.dishSlots?.sideSlot || r.dish_slots?.side_slot || []).map(model.dishSlotDto),
            },
            social: model.socialViewDto(r.social),
            layout: model.layoutDto(r.layout),
            expansion: model.expansionDto(r.expansion),
            score: model.scoreDto(r.score),
        };
    });
}

/** 菜谱：全部菜品研发进度（GetAllRecipeProgress） */
async function getRecipeProgress() {
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('recipeProgress');
        const recipes: Record<string, any> = {};
        const rawRecipes = reply?.recipes || {};
        for (const [dishId, r] of Object.entries(rawRecipes)) {
            const p: any = r || {};
            // protobufjs 对 map<int64, T> 的 key 会把 Long 对象转成二进制字符串，不能直接用；
            // 菜品 id 以 value.dish_id 为准（该字段必填），key 仅兜底。
            const realDishId = model.num(p.dish_id ?? p.dishId);
            const key = realDishId ? String(realDishId) : String(dishId);
            const dishInfo = describe.dish(realDishId || model.num(dishId));
            recipes[key] = {
                dishId: realDishId || model.num(dishId),
                name: dishInfo.name,
                image: dishInfo.image,
                recipeState: toNum(p.recipe_state ?? p.recipeState),
                hasRedDot: !!(p.has_red_dot ?? p.hasRedDot),
                learnSource: toNum(p.learn_source ?? p.learnSource),
                proficiency: model.num(p.proficiency),
                researchProgress: p.research_progress || p.researchProgress ? {
                    startAtMs: model.num(p.research_progress?.start_at_ms ?? p.researchProgress?.startAtMs),
                    durationMs: model.num(p.research_progress?.duration_ms ?? p.researchProgress?.durationMs),
                    endAtMs: model.num(p.research_progress?.end_at_ms ?? p.researchProgress?.endAtMs),
                } : null,
                trialProgress: p.trial_progress || p.trialProgress ? {
                    failCount: model.num(p.trial_progress?.fail_count ?? p.trialProgress?.failCount),
                    canReveal: !!(p.trial_progress?.can_reveal ?? p.trialProgress?.canReveal),
                } : null,
            };
        }
        const cuisineId = model.num(reply?.cuisine_id ?? reply?.cuisineId);
        return {
            serverTime: model.getServerTimeSec(),
            cuisineId,
            cuisineName: cuisineId ? restaurantConfig.getCuisineName(cuisineId) : '',
            cuisineChangesUsed: toNum(reply?.cuisine_changes_used ?? reply?.cuisineChangesUsed),
            settings: reply?.settings ? {
                restockThresholdPermyriad: model.num(reply.settings.restock_threshold_permyriad ?? reply.settings.restockThresholdPermyriad),
                lowStockThresholdPermyriad: model.num(reply.settings.low_stock_threshold_permyriad ?? reply.settings.lowStockThresholdPermyriad),
            } : null,
            recipes,
        };
    });
}

/** 工作：员工总览 + 雇佣记录 + 偷师派遣 + 家中客人 */
async function getWorkOverview() {
    return transport.inRestaurant(async () => {
        const employ = await transport.rpc('employOverview');
        const records = await transport.rpc('employmentRecords');
        const dispatches = await transport.rpc('studyDispatches');
        const learners = await transport.rpc('hostLearners');
        const employer = employ?.employer_state || employ?.employerState || {};
        const employee = employ?.employee_state || employ?.employeeState || {};
        return {
            serverTime: model.getServerTimeSec(),
            employer: {
                staffs: (employer.staffs || []).map(model.staffDto),
                maxStaffs: model.num(employer.max_staffs ?? employer.maxStaffs),
                quotas: (employer.quotas || []).map((q: any) => ({ job: toNum(q.job), count: model.num(q.count), max: model.num(q.max) })),
            },
            employee: {
                hireState: toNum(employee.hire_state ?? employee.hireState),
                active: (employee.active || []).map(employmentDto),
                history: (employee.history || []).map(employmentDto),
                todayBuffs: (employee.today_buffs || employee.todayBuffs || []).map(model.buffDto),
            },
            records: (records?.records || []).map((r: any) => ({
                employmentId: model.num(r.employment_id ?? r.employmentId),
                profile: model.profileDto(r.profile),
                job: toNum(r.job),
                startAt: model.num(r.start_at ?? r.startAt),
                endAt: model.num(r.end_at ?? r.endAt),
                workSec: model.num(r.work_sec ?? r.workSec),
                reason: toNum(r.reason),
                baseWage: model.num(r.base_wage ?? r.baseWage),
                employeeFinal: model.num(r.employee_final ?? r.employeeFinal),
                claimedAt: model.num(r.claimed_at ?? r.claimedAt),
            })),
            studyDispatches: (dispatches?.records || []).map(studyDispatchDto),
            hostLearners: (learners?.learners || []).map((l: any) => {
                const learner = l.learner || {};
                const learnerDishId = model.num(learner.dish_id ?? learner.dishId);
                const learnerDish = describe.dish(learnerDishId);
                return {
                    profile: model.profileDto(learner.profile),
                    dispatchId: model.num(learner.dispatch_id ?? learner.dispatchId),
                    dishId: learnerDishId,
                    dishName: learnerDish.name,
                    dishImage: learnerDish.image,
                    learnedSec: model.num(learner.learned_sec ?? learner.learnedSec),
                    planStudySec: model.num(learner.plan_study_sec ?? learner.planStudySec),
                    protectionEndAtMs: model.num(learner.protection_end_at ?? learner.protectionEndAt),
                    expectedProficiency: model.num(learner.expected_proficiency ?? learner.expectedProficiency),
                    payableTuition: l.payable_tuition ? model.itemDto(l.payable_tuition) : null,
                };
            }),
            dailyTuitionEarned: learners?.daily_tuition_earned ? model.itemDto(learners.daily_tuition_earned) : null,
            dailyTuitionCap: learners?.daily_tuition_cap ? model.itemDto(learners.daily_tuition_cap) : null,
        };
    });
}

// protobufjs 的 map<int64, int64> key 是二进制字符串（Long 对象 stringify）；转成数值字符串。
function mapIntKeys(source: any): Record<string, number> {
    if (!source || typeof source !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [rawKey, rawValue] of Object.entries(source)) {
        let key = '';
        if (/^\d+$/.test(rawKey)) key = rawKey;
        else {
            const buf = Buffer.from(rawKey, 'binary');
            if (buf.length >= 8) key = buf.readBigInt64LE(0).toString();
            else if (buf.length >= 4) key = String(buf.readInt32LE(0));
        }
        const value = typeof rawValue === 'object' && rawValue !== null ? Number((rawValue as any).low ?? 0) + Number((rawValue as any).high ?? 0) * 4294967296 : Number(rawValue);
        if (key) out[key] = Number.isFinite(value) ? value : 0;
    }
    return out;
}

function employmentDto(e: any) {
    return {
        employmentId: model.num(e.employment_id ?? e.employmentId),
        profile: model.profileDto(e.profile),
        job: toNum(e.job),
        startAt: model.num(e.start_at ?? e.startAt),
        endAt: model.num(e.end_at ?? e.endAt),
        status: toNum(e.status),
        expectWage: model.num(e.expect_wage ?? e.expectWage),
        actualWage: model.num(e.actual_wage ?? e.actualWage),
    };
}
function studyDispatchDto(r: any) {
    const dishId = model.num(r.dish_id ?? r.dishId);
    const dish = describe.dish(dishId);
    return {
        dispatchId: model.num(r.dispatch_id ?? r.dispatchId),
        state: toNum(r.state),
        hostGid: model.num(r.host_gid ?? r.hostGid),
        dishId,
        dishName: dish.name,
        dishImage: dish.image,
        startAtMs: model.num(r.start_at ?? r.startAt),
        learnedSec: model.num(r.learned_sec ?? r.learnedSec),
        planStudySec: model.num(r.plan_study_sec ?? r.planStudySec),
        protectionEndAtMs: model.num(r.protection_end_at ?? r.protectionEndAt),
        expectedProficiency: model.num(r.expected_proficiency ?? r.expectedProficiency),
        pendingProficiency: model.num(r.pending_proficiency ?? r.pendingProficiency),
        gainedProficiency: model.num(r.gained_proficiency ?? r.gainedProficiency),
        recallReadyAtMs: model.num(r.recall_ready_at ?? r.recallReadyAt),
        endReason: toNum(r.end_reason ?? r.endReason),
        hostType: toNum(r.host_type ?? r.hostType),
    };
}

/** 仓库：家具库存 + 装饰积分 + 布局套装 */
async function getWarehouseOverview() {
    return transport.inRestaurant(async () => {
        const inventory = await transport.rpc('buildInventory');
        // GetLayoutSet 在 2026-12-28 实测持续返回 1020002 网络繁忙（客户端本次也没有调用它），
        // 仓库页以家具库存为主，布局套装失败不阻塞整个仓库响应。
        let layoutSet: any = null;
        try { layoutSet = await transport.rpc('layoutSet'); } catch (e: any) { transport.logWarn('餐厅', `布局套装读取失败: ${e?.message || e}`); }
        return {
            serverTime: model.getServerTimeSec(),
            furnitures: (inventory?.furnitures || []).map((f: any) => {
                const itemId = model.num(f.item_id ?? f.itemId);
                const info = describe.furniture(itemId);
                const skinId = f.skin ? model.num(f.skin.skin_id ?? f.skin.skinId) : 0;
                const skin = skinId ? describe.furnitureSkin(skinId) : null;
                return {
                instanceId: model.num(f.instance_id ?? f.instanceId),
                itemId,
                name: info.name,
                image: info.image,
                level: model.num(f.level),
                placement: f.placement ? {
                    zoneId: model.num(f.placement.zone_id ?? f.placement.zoneId),
                    positionX: model.num(f.placement.position_x ?? f.placement.positionX),
                    positionY: model.num(f.placement.position_y ?? f.placement.positionY),
                    direction: toNum(f.placement.direction),
                } : null,
                skinId,
                skinName: skin?.name || '',
                skinImage: skin?.image || '',
                };
            }),
            // 家具商品：id / item_id / 价格 / 单价 / 限购 / 已解锁；客户端 GoodsInfo 字段
            furnitureGoods: (inventory?.furniture_goods || inventory?.furnitureGoods || []).map((g: any) => {
                const itemId = model.num(g.item_id ?? g.itemId);
                const info = describe.restaurantItem(itemId);
                const grid = restaurantConfig.getFurnitureGrid(itemId);
                return {
                    id: model.num(g.id),
                    itemId,
                    name: info.name,
                    image: info.image,
                    furnitureType: grid?.type || '',
                    gridWidth: grid?.width || 1,
                    gridHeight: grid?.height || 1,
                    placeLayer: grid?.placeLayer ?? 0,
                    directionMask: grid?.directionMask ?? 15,
                    itemCount: model.num(g.item_count ?? g.itemCount),
                    price: model.num(g.price),
                    limitCount: model.num(g.limit_count ?? g.limitCount),
                    unlocked: !!g.unlocked,
                    owned: !!g.owned,
                };
            }),
            furnitureGoodsCount: (inventory?.furniture_goods || inventory?.furnitureGoods || []).length,
            // 拥有/上限按家具类型的统计（map key 是类型 id；protobufjs 的 int64 key 需转数值）
            ownedByFurnitureType: mapIntKeys(inventory?.owned_by_furniture_type || inventory?.ownedByFurnitureType),
            limitByFurnitureType: mapIntKeys(inventory?.limit_by_furniture_type || inventory?.limitByFurnitureType),
            skinIds: (inventory?.skin_ids || inventory?.skinIds || []).map(model.num),
            skinGoods: (inventory?.skin_goods || inventory?.skinGoods || []).map((g: any) => {
                const itemId = model.num(g.item_id ?? g.itemId);
                const info = describe.restaurantItem(itemId);
                const skinInfo = describe.furnitureSkin(itemId);
                return {
                    id: model.num(g.id),
                    itemId,
                    name: info.name || skinInfo.name,
                    image: info.image || skinInfo.image,
                    furnitureId: skinInfo.furnitureId,
                    price: model.num(g.price),
                    unlocked: !!g.unlocked,
                    owned: !!g.owned,
                };
            }),
            layoutSet: {
                activeLayoutId: model.num(layoutSet?.layout_set?.active_layout_id ?? layoutSet?.layoutSet?.activeLayoutId ?? layoutSet?.layoutSet?.activeLayoutId),
                briefs: (layoutSet?.layout_set?.briefs || layoutSet?.layoutSet?.briefs || []).map((b: any) => ({
                    layoutId: model.num(b.layout_id ?? b.layoutId),
                    name: String(b.name || ''),
                    active: !!b.active,
                    hasSavedLayout: !!(b.has_saved_layout ?? b.hasSavedLayout),
                    lastSaveAt: model.num(b.last_save_at ?? b.lastSaveAt),
                    version: model.num(b.version),
                })),
                products: (layoutSet?.products || []).map((p: any) => ({
                    layoutId: model.num(p.layout_id ?? p.layoutId),
                    unlocked: !!p.unlocked,
                })),
                expansion: model.expansionDto(layoutSet?.expansion),
            },
        };
    });
}

/** 装饰布局详情（GetLayout）：布局内家具逐项 */
async function getLayoutDetail(layoutId?: string | number) {
    const input: any = {};
    if (layoutId !== undefined && layoutId !== null && String(layoutId).trim() !== '') {
        const id = String(layoutId).trim();
        if (!/^\d+$/.test(id)) throw model.error('INVALID_LAYOUT_ID', '布局编号无效');
        input.layout_id = id;
    }
    return transport.inRestaurant(async () => {
        const reply = await transport.rpc('layout', input);
        const zones = mapZones();
        return {
            serverTime: model.getServerTimeSec(),
            layout: model.layoutDto(reply?.layout),
            expansion: model.expansionDto(reply?.expansion),
            map: restaurantConfig.getMapConfig(),
            zones,
            // 室内裁剪框（网格坐标）：所有 indoor 区域段的并集；装修视图只画这一块。
            indoorBounds: indoorBoundsOf(zones),
        };
    });
}

/** 室内裁剪框（网格坐标）：所有 indoor 区域段的 union，含端点（x..x+cols, y..y+rows）。 */
function indoorBoundsOf(zones: any[]) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const z of zones || []) {
        if (!z.indoor) continue;
        for (const s of z.segments || []) {
            minX = Math.min(minX, s.x);
            minY = Math.min(minY, s.y);
            maxX = Math.max(maxX, s.x + s.cols);
            maxY = Math.max(maxY, s.y + s.rows);
        }
    }
    return Number.isFinite(minX) ? { x: minX, y: minY, cols: maxX - minX, rows: maxY - minY } : null;
}

/** 区域列表（供布局图按 zone 渲染/校验）。 */
function mapZones() {
    const map = restaurantConfig.getMapConfig();
    const segments = String(map?.zones || '').split(';').filter(Boolean).map((seg: string) => {
        const [zoneId, layer, x, y, cols, rows] = seg.split(':').map(Number);
        return { zoneId, layer, x, y, cols, rows };
    });
    const zones = restaurantConfig.getZones();
    return zones.map((z: any) => ({
        id: Number(z.id), name: z.name || '',
        // 室内区域（厨房/大厅/出餐区/墙/学艺区）标 indoor=true；街区（104）是室外，装修视图不显示。
        indoor: isIndoorZone(Number(z.id)),
        allowedFurnitureTypes: z.allowedFurnitureTypes || [],
        allowedDirection: z.allowedDirection ?? 15,
        segments: segments.filter((s: any) => s.zoneId === Number(z.id)),
    }));
}

/** 室内区域 id：101 厨房、102 大厅、103 出餐区、105 东北墙、106 西北墙、107 学艺区；104 街区为室外。 */
const INDOOR_ZONE_IDS = new Set([101, 102, 103, 105, 106, 107]);
function isIndoorZone(zoneId: number): boolean {
    return INDOOR_ZONE_IDS.has(Number(zoneId));
}

module.exports = {
    ...require('./actions'),
    getRestaurantState,
    getRestaurantVisitorView,
    getRecipeProgress,
    getWorkOverview,
    getWarehouseOverview,
    getLayoutDetail,
    getDecorPlan,
};


/**
 * 装修度规划（P0-2）：读取服务端装修数据后调用纯函数 decor-plan 计算性价比。
 * 依赖：餐厅状态 score + GetBuildInventory + （可选）GetDecorLevelRewards 门槛表。
 * 货币余额通过 state 中的 coins（见 getCoinBalance）读取；拿不到时只算 0 并标 blocked，不伪造。
 */
async function getDecorPlan() {
    return transport.inRestaurant(async () => {
        const state = await transport.rpc('restaurant');
        const inventory = await transport.rpc('buildInventory');
        let rewards: any[] = [];
        try {
            const rr = await transport.rpc('decorLevelRewards');
            rewards = (rr?.levels || []).map((l: any) => ({ level: model.num(l.level), requiredScore: model.num(l.required_score ?? l.requiredScore) }));
        } catch (e: any) {
            transport.logWarn('餐厅', `装修度门槛表读取失败: ${e?.message || e}`);
        }
        const r = model.restaurantDto(state?.restaurant || state);
        const coin = model.num(state?.restaurant?.profile?.coin ?? state?.coin ?? 0);
        const plans = {
            score: r.score,
            rewards,
            instances: (inventory?.furnitures || []).map((f: any) => ({
                instanceId: model.num(f.instance_id ?? f.instanceId),
                itemId: model.num(f.item_id ?? f.itemId),
                level: model.num(f.level),
                zoneId: f.placement ? model.num(f.placement.zone_id ?? f.placement.zoneId) : undefined,
                positionX: f.placement ? model.num(f.placement.position_x ?? f.placement.positionX) : undefined,
            })),
            furnitureGoods: (inventory?.furniture_goods || inventory?.furnitureGoods || []).map((g: any) => ({
                id: model.num(g.id), itemId: model.num(g.item_id ?? g.itemId),
                price: model.num(g.price), limitCount: model.num(g.limit_count ?? g.limitCount),
                boughtNum: model.num(g.bought_num ?? g.boughtNum), unlocked: !!g.unlocked,
            })),
            skinGoods: (inventory?.skin_goods || inventory?.skinGoods || []).map((g: any) => ({
                id: model.num(g.id), itemId: model.num(g.item_id ?? g.itemId),
                price: model.num(g.price), unlocked: !!g.unlocked, owned: !!g.owned,
            })),
            balances: [{ currencyId: 1034, amount: coin }],
        };
        return {
            serverTime: model.getServerTimeSec(),
            score: r.score,
            coin,
            plan: require('./decor-plan').planNextDecorLevel(
                plans.score, plans.rewards, plans.instances, plans.furnitureGoods, plans.skinGoods, plans.balances,
            ),
        };
    });
}

