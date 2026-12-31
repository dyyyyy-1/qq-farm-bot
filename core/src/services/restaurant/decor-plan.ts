export {};

/**
 * 餐厅装修度计算引擎（纯函数，可单测）。
 *
 * 输入：当前 DecorScore（total/furniture/skin/expansion/decor_level/next_decor_level_score）、
 *       DecorLevelReward 门槛表、已拥有家具实例、在售家具商品与皮肤商品、货币余额。
 * 输出：升到下一档装修度（或更高档）的候选动作与推荐组合。
 *
 * 口径（来自抓包与配置，见 core/tests/fixtures/restaurant-decor-capture.json）：
 * - DecorScore = furniture_score + skin_score + expansion_score（抓包实例：542 + 1311 = 1853）。
 * - 家具物品的 `score`（RSTRestaurantFurniture.score）是已摆放家具的 furniture_score 基础
 *   （例如桌椅 56、灶台 44、出餐台 0；抓包中 44 件家具合计 542 可反推验证）。
 * - 皮肤：每件已摆放家具换成更高分的皮肤可提升 skin_score；增幅 = 目标皮肤所属家具的
 *   furniture 表 score 差值（具体皮肤分需按 `RSTRestaurantFurnitureSkin` / `RSTRestaurantFurnitureLevel` 计算，
 *   当前协议/配置只给了 `score` 为 0 与家具类型 + 等级 buff；**未确认**具体皮肤分值，故皮肤只做
 *   “同家具/更高评分皮肤”的候选，分值缺失时明确标 unconfirmed，不伪造数字）。
 * - 家具升级：`RSTRestaurantFurnitureLevelNeed{type,level,count,cond,items_need}` +
 *   `RSTRestaurantFurnitureLevel{type,level,score_gain,buff_ids}`；`score_gain` 为 0，
 *   升级主要给 buff（不直接加装修度），所以升级不进入“性价比”排序，只作为附加提示。
 * - 扩容：`Expansion{x,y,count}` 影响 expansion_score；抓包中没有扩容价格字段，
 *   `ExpandLayout` 是否收费/收费多少 **未确认**，因此扩容只列出“可扩容”提示，不进入排序。
 *
 * 安全性：所有数值来自服务端状态与静态配置；买不起、未解锁、限购已满、资源未知的项都不进推荐；
 * 算不出来时返回空选项和明确原因，绝不输出 0 冒充结果。
 */

const rc = require('../../config/restaurant-config');

function num(v: any): number {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function parsePrice(sells: any): { currencyId: number, price: number } {
    const first = String(sells || '').split(';')[0] || '';
    const [cid, price] = first.split(':');
    return { currencyId: num(cid), price: num(price) };
}

interface ScoreInput {
    totalScore?: number,
    furnitureScore?: number,
    skinScore?: number,
    expansionScore?: number,
    decorLevel?: number,
    nextDecorLevelScore?: number,
}

interface FurnitureInstance {
    instanceId: number,
    itemId: number,
    level: number,
    skinId?: number,
    zoneId?: number,
    positionX?: number,
    positionY?: number,
}

interface FurnitureGood {
    id: number, itemId: number, name?: string, price: number, limitCount?: number,
    boughtNum?: number, unlocked?: boolean, owned?: boolean, itemCount?: number,
}

interface SkinGood {
    id: number, itemId: number, name?: string, price: number, limitCount?: number,
    boughtNum?: number, unlocked?: boolean, owned?: boolean,
}

interface Balance {
    currencyId: number,
    amount: number,
}

interface Candidate {
    action: 'buyFurniture' | 'buySkin' | 'upgradeFurniture' | 'expand'
    /** 目标家具/皮肤/商品 id */
    targetId: number,
    itemId?: number,
    name: string,
    cost: number,
    currencyId: number,
    scoreGain: number,
    /** 每 1 点装修度花费；scoreGain=0 时为 null（不可比较） */
    costPerScore: number | null,
    affordable: boolean,
    reason?: string,
    unconfirmed?: string[],
}

interface UpgradePlan {
    current: { totalScore: number, decorLevel: number, nextDecorLevelScore: number, gap: number },
    nextLevel: number | null,
    nextLevelScore: number | null,
    /** 只包含“现在做得到”的动作（买得起、已解锁、限购未满、分数增量已知） */
    candidates: Candidate[],
    /** 按 costPerScore 升序（同分按 scoreGain 降序），取到“够到下一档”的最小前缀 */
    recommended: Candidate[],
    recommendedCost: number,
    recommendedGain: number,
    /** 到达下一档后仍差多少分（推荐组合仍不够时） */
    remainingGapAfter: number,
    /** 不能进入排序或未确认的信息 */
    notes: string[],
    /** 没有任何可行动作时的原因（用于 UI 明确展示，不用 0 代替） */
    blockedReason: string,
}

/**
 * 计算升到下一档装修度的最省资源方案。
 *
 * @param score 当前 DecorScore（来自 getRestaurantState / getLayoutDetail 的 restaurant.score）
 * @param rewards DecorLevelReward 门槛表（[{level, requiredScore, ...}]），来自 GetDecorLevelRewards
 * @param instances 已拥有家具实例（GetBuildInventory.furnitures）
 * @param furnitureGoods 在售家具商品（GetBuildInventory.furniture_goods）
 * @param skinGoods 在售皮肤商品（GetBuildInventory.skin_goods）
 * @param balances 各货币余额（[{currencyId, amount}]）；缺失的货币按 0 处理
 */
function planNextDecorLevel(
    score: Partial<ScoreInput> | null | undefined,
    rewards: any[] | null | undefined,
    instances: FurnitureInstance[] | null | undefined,
    furnitureGoods: FurnitureGood[] | null | undefined,
    skinGoods: SkinGood[] | null | undefined,
    balances: Balance[] | null | undefined,
): UpgradePlan {
    const notes: string[] = [];
    const s = score || {};
    const total = num((s as any).totalScore ?? (s as any).total_score);
    const decorLevel = num((s as any).decorLevel ?? (s as any).decor_level);
    const nextScore = num((s as any).nextDecorLevelScore ?? (s as any).next_decor_level_score);
    const gap = Math.max(0, nextScore - total);

    const rewardTable = (rewards || []).map((r: any) => ({
        level: num(r.level), requiredScore: num(r.requiredScore ?? r.required_score),
    })).filter(r => r.level > 0).sort((a, b) => a.level - b.level);

    let nextLevel: number | null = null;
    let nextLevelScore: number | null = null;
    if (rewardTable.length) {
        const next = rewardTable.find(r => r.level > decorLevel && r.requiredScore > total);
        if (next) { nextLevel = next.level; nextLevelScore = next.requiredScore; }
        else {
            // 当前分数已超过奖励表里最高档
            const top = rewardTable[rewardTable.length - 1];
            if (top && top.requiredScore <= total) { nextLevel = null; nextLevelScore = null; }
        }
    }
    // 服务端给的 next_decor_level_score 是权威的“下一档分数”；奖励表只用于确认档位号
    const effectiveNextScore = nextScore > total ? nextScore : (nextLevelScore && nextLevelScore > total ? nextLevelScore : null);
    const effectiveGap = effectiveNextScore !== null ? effectiveNextScore - total : 0;

    const balancesMap = new Map<number, number>();
    for (const b of balances || []) balancesMap.set(num(b.currencyId), num(b.amount));

    const candidates: Candidate[] = [];
    const seenFurniture = new Set<number>();

    // 已拥有但未摆放的家具实例：摆放上去才加 furniture_score（值 = 家具表 score）
    // 抓包中没有“未摆放实例”的显式字段，但 GetBuildInventory.furnitures 含 placement=null 的实例。
    for (const inst of instances || []) {
        const itemId = num(inst.itemId);
        const grid = rc.getFurnitureGrid(itemId);
        if (!grid) continue;
        if (inst.zoneId !== undefined && inst.zoneId !== null && inst.positionX !== undefined) {
            continue; // 已摆放的实例不计入新增候选
        }
        if (seenFurniture.has(itemId)) continue;
        seenFurniture.add(itemId);
        const gain = num(grid.score);
        candidates.push({
            action: 'buyFurniture',
            targetId: inst.instanceId,
            itemId,
            name: `摆放 ${inst.instanceId}`,
            cost: 0,
            currencyId: 0,
            scoreGain: gain,
            costPerScore: gain > 0 ? 0 : null,
            affordable: gain > 0,
            reason: gain > 0 ? undefined : '该家具不带装修度分数',
            unconfirmed: ['摆放已拥有家具的家具分口径：按家具表 score；抓包未含完全同口径的未摆放实例'],
        });
    }

    // 在售家具商品：买一件 → 摆上去得 furniture 表 score
    for (const good of furnitureGoods || []) {
        const itemId = num(good.itemId ?? (good as any).item_id);
        const grid = rc.getFurnitureGrid(itemId);
        if (!grid) continue;
        const price = num(good.price);
        const unlocked = good.unlocked !== false;
        const limit = num(good.limitCount ?? (good as any).limit_count);
        const bought = num((good as any).boughtNum ?? (good as any).bought_num);
        const limitLeft = limit <= 0 ? Infinity : Math.max(0, limit - bought);
        const gain = num(grid.score);
        const affordableBalance = balancesMap.get(1034) ?? 0; // 家具商品价格币种 = 美食金币 1034（抓包 40001 price 320）
        const affordable = unlocked && limitLeft > 0 && price <= affordableBalance;
        const reasons: string[] = [];
        if (!unlocked) reasons.push('未解锁');
        if (limitLeft <= 0) reasons.push('限购已满');
        if (price > affordableBalance) reasons.push(`美食金币不足（需要 ${price}，有 ${affordableBalance}）`);
        if (gain <= 0) reasons.push('该家具不带装修度分数');
        candidates.push({
            action: 'buyFurniture',
            targetId: num(good.id),
            itemId,
            name: (good as any).name || `家具 ${itemId}`,
            cost: price,
            currencyId: 1034,
            scoreGain: gain,
            costPerScore: gain > 0 ? price / gain : null,
            affordable: affordable && gain > 0,
            reason: reasons.length ? reasons.join('；') : undefined,
            // 口径已验证：抓包 session-1798441169428 中 44 件已摆放家具的 score 之和 = 542 = 服务端 furniture_score
            unconfirmed: ['未摆放实例的加分需等摆放到布局（SaveLayout）后由服务端确认'],
        });
    }

    // 在售皮肤商品：皮肤分增幅口径未确认（FurnitureSkin 无 score），只登记、不排序
    for (const good of skinGoods || []) {
        const itemId = num(good.itemId ?? (good as any).item_id);
        const skin = rc.getFurnitureSkinById(itemId);
        if (!skin) continue;
        const price = num(good.price);
        const unlocked = good.unlocked !== false;
        const owned = !!good.owned;
        const balance = balancesMap.get(1034) ?? 0;
        const affordable = unlocked && !owned && price <= balance;
        candidates.push({
            action: 'buySkin',
            targetId: num(good.id),
            itemId,
            name: (good as any).name || `皮肤 ${itemId}`,
            cost: price,
            currencyId: 1034,
            scoreGain: 0,
            costPerScore: null,
            affordable: affordable && false, // 皮肤分值未确认，不进入推荐
            reason: owned ? '已拥有' : (!unlocked ? '未解锁' : '皮肤装修度增幅口径未确认'),
            unconfirmed: ['皮肤分（skin_score）增幅口径未确认，未纳入性价比排序'],
        });
    }

    // 升级：score_gain=0（升级主要给 buff），不进入排序，只提示
    const upgradeable = (instances || []).filter(i => rc.getFurnitureGrid(i.itemId));
    if (upgradeable.length) {
        notes.push('家具升级（UpgradeFurniture）在家具表中 score_gain=0，主要通过 buff 生效，未纳入装修度性价比排序');
    }
    if ((instances || []).length === 0) notes.push('没有已拥有家具实例');

    const rankable = candidates.filter(c => c.affordable && c.scoreGain > 0 && c.costPerScore !== null);
    rankable.sort((a, b) => (a.costPerScore! - b.costPerScore!) || (b.scoreGain - a.scoreGain));

    // 贪心：按性价比从高到低取到够到下一档；买不满时给出剩余缺口
    const recommended: Candidate[] = [];
    let gain = 0;
    let cost = 0;
    // 贪心只在余额内取：预算 2000 不能推荐 6680 的组合
    let budget = Math.max(0, balancesMap.get(1034) ?? 0);
    for (const c of rankable) {
        if (gain >= effectiveGap) break;
        if (c.cost > budget) continue;
        recommended.push(c);
        gain += c.scoreGain;
        cost += c.cost;
        budget -= c.cost;
    }
    const remainingGapAfter = Math.max(0, effectiveGap - gain);

    let blockedReason = '';
    if (nextScore > 0 && nextScore <= total) blockedReason = '当前装修度已达到下一档门槛';
    else if (effectiveNextScore === null) blockedReason = '服务端未给出下一档装修度分数（next_decor_level_score 缺失或已满级）';
    else if (effectiveGap <= 0) blockedReason = '当前装修度已达到下一档门槛';
    else if (!rankable.length) blockedReason = '没有可负担且分数增量已知的家具购买/摆放动作';
    else if (remainingGapAfter > 0) blockedReason = `可执行动作全部做完仍差 ${remainingGapAfter} 分`;

    return {
        current: { totalScore: total, decorLevel, nextDecorLevelScore: effectiveNextScore ?? 0, gap: effectiveGap },
        nextLevel,
        nextLevelScore: effectiveNextScore,
        candidates: candidates.sort((a, b) => {
            const pa = a.costPerScore ?? Number.POSITIVE_INFINITY;
            const pb = b.costPerScore ?? Number.POSITIVE_INFINITY;
            return (pa - pb) || (b.scoreGain - a.scoreGain);
        }),
        recommended,
        recommendedCost: cost,
        recommendedGain: gain,
        remainingGapAfter,
        notes,
        blockedReason,
    };
}

module.exports = { planNextDecorLevel, parsePrice };
