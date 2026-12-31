export {};

/**
 * QQ 餐厅只读巡查。
 *
 * 协议来源：
 * - 官方客户端 game.js 静态生成的 restaurantpb 消息（2026-12-28 版本 1.19.0.2_20261228）
 * - 同日实机抓包 session-1798441169428（操作：补货、换菜、驱逐、一键打扫、好友家打扫、偷吃、丢垃圾）
 *
 * 本文件第一批只提供**只读**查询：餐厅主状态、菜谱（研发进度）、工作（员工/偷师）、仓库（装修资产）。
 * 不发送任何写操作 RPC。
 */

const { types } = require('../../utils/proto');
const { getServerTimeSec, toNum } = require('../../utils/utils');
const { getItemById, getItemImageById } = require('../../config/gameConfig');
const describe = require('./describe');
const transport = require('./transport');

function error(code: string, message: string): Error {
    const err: any = new Error(message);
    err.code = code;
    return err;
}
function int64(value: any): string {
    if (value == null) return '0';
    if (typeof value === 'string') return /^-?\d+$/.test(value) ? value : '0';
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object' && typeof value.toString === 'function') {
        const s = value.toString();
        return /^-?\d+$/.test(s) ? s : '0';
    }
    return Number.isSafeInteger(value) ? String(value) : '0';
}
function num(value: any): number {
    const v = Number(int64(value));
    return Number.isFinite(v) ? v : 0;
}
function itemDto(item: any) {
    const id = num(item?.id);
    const count = num(item?.count);
    const info = describe.item(id);
    return {
        id,
        count,
        name: info.name || getItemById(id)?.name || `物品${id}`,
        image: info.image || getItemImageById(id) || '',
    };
}

/** 餐厅主状态（GetRestaurant）。回包结构见 client GetRestaurantReply.restaurant。 */
function restaurantDto(raw: any) {
    const r = raw || {};
    const profile = r.profile || r.profile === null ? (r.profile || {}) : {};
    const slots = r.dish_slots || r.dishSlots || {};
    const mainSlots = (slots.main_slot || slots.mainSlot || []).map(dishSlotDto);
    const sideSlots = (slots.side_slot || slots.sideSlot || []).map(dishSlotDto);
    const openOrders = (r.open_orders || r.openOrders || []).map(orderDto);
    const staffs = (r.staffs || []).map(staffDto);
    const social = socialViewDto(r.social);
    const forecast = r.business_forecast || r.businessForecast || null;
    const score = r.score || null;
    const layout = r.layout || null;
    const expansion = r.expansion || null;
    return {
        status: toNum(r.status),
        profile: {
            name: String(profile.name || ''),
            level: num(profile.level),
            exp: num(profile.exp),
            createdAt: num(profile.created_at || profile.createdAt),
            characterId: num(profile.character_id || profile.characterId),
        },
        dishSlots: { mainSlots, sideSlots },
        openOrders,
        staffs,
        social,
        layout: layoutDto(layout),
        expansion: expansionDto(expansion),
        score: scoreDto(score),
        forecast: forecast ? {
            sellOutAtMs: num(forecast.sell_out_at_ms || forecast.sellOutAtMs),
            coinPerHour: num(forecast.coin_per_hour || forecast.coinPerHour),
            expPerHour: num(forecast.exp_per_hour || forecast.expPerHour),
            ordersPerHour: num(forecast.orders_per_hour || forecast.ordersPerHour),
        } : null,
    };
}

function dishSlotDto(slot: any) {
    const dishId = num(slot.dish_id || slot.dishId);
    const info = describe.dish(dishId);
    return {
        slotId: num(slot.slot_id || slot.slotId),
        unlocked: !!slot.unlocked,
        slotType: toNum(slot.slot_type || slot.slotType),
        dishId,
        dishName: info.name,
        dishImage: info.image,
        remaining: num(slot.remaining),
        capacity: num(slot.capacity),
    };
}
function orderDto(o: any) {
    const mainDishId = num(o.main_dish_id || o.mainDishId);
    const sideDishId = num(o.side_dish_id || o.sideDishId);
    const main = describe.dish(mainDishId);
    const side = describe.dish(sideDishId);
    return {
        orderId: num(o.order_id || o.orderId),
        placeId: num(o.place_id || o.placeId),
        mainDishId,
        mainDishName: main.name,
        mainDishImage: main.image,
        sideDishId,
        sideDishName: side.name,
        sideDishImage: side.image,
        createdAtMs: num(o.created_at_ms || o.createdAtMs),
        checkoutAtMs: num(o.checkout_at_ms || o.checkoutAtMs),
        clientOrderId: num(o.client_order_id || o.clientOrderId),
    };
}
function profileDto(p: any) {
    return {
        gid: num(p?.gid),
        name: String(p?.name || ''),
        avatarUrl: String(p?.avatar_url || p?.avatarUrl || ''),
        avatarId: num(p?.avatar_id || p?.avatarId),
        source: toNum(p?.source),
        characterId: num(p?.character_id || p?.characterId),
    };
}
function staffDto(s: any) {
    return {
        staffId: num(s.staff_id || s.staffId),
        profile: profileDto(s.profile),
        job: toNum(s.job),
        buffs: (s.buffs || []).map(buffDto),
        endAt: num(s.end_at || s.endAt),
        canChangeJob: !!s.can_change_job || !!s.canChangeJob,
        cfgId: num(s.cfg_id || s.cfgId),
        employmentId: num(s.employment_id || s.employmentId),
    };
}
function buffDto(b: any) {
    return {
        type: toNum(b?.type),
        grade: num(b?.grade),
        effectValue: num(b?.effect_value || b?.effectValue),
        dayStart: num(b?.day_start || b?.dayStart),
        name: String(b?.name || ''),
        endTime: num(b?.end_time || b?.endTime),
        cfgId: num(b?.cfg_id || b?.cfgId),
        scopeKind: toNum(b?.scope_kind || b?.scopeKind),
        scopeRole: toNum(b?.scope_role || b?.scopeRole),
    };
}
function socialViewDto(social: any) {
    const s = social || {};
    return {
        moochStatus: (() => {
            const m = s.mooch_status || s.moochStatus;
            if (!m) return null;
            return {
                enabled: !!m.enabled,
                canMooch: !!(m.can_mooch ?? m.canMooch),
                nextMoochAtMs: num(m.next_mooch_at_ms ?? m.nextMoochAtMs),
                blockReason: toNum(m.block_reason ?? m.blockReason),
                stageId: num(m.stage_id ?? m.stageId),
            };
        })(),
        trashes: (s.trashes || []).map((t: any) => ({
            trashId: num(t.trash_id || t.trashId),
            placerGid: num(t.placer_gid || t.placerGid),
            appearanceId: num(t.appearance_id || t.appearanceId),
        })),
        socialItems: (s.social_items || s.socialItems || []).map((i: any) => ({
            instanceId: num(i.instance_id || i.instanceId),
            itemId: num(i.item_id || i.itemId),
            placerGid: num(i.placer_gid || i.placerGid),
            expiresAt: num(i.expires_at || i.expiresAt),
            useConfigId: num(i.use_config_id || i.useConfigId),
            x: num(i.x), y: num(i.y),
            placerAvatarUrl: String(i.placer_avatar_url || i.placerAvatarUrl || ''),
        })),
        canCleanTrash: (s.can_clean_trash ?? s.canCleanTrash) === undefined ? null : !!(s.can_clean_trash ?? s.canCleanTrash),
    };
}
function layoutDto(layout: any) {
    if (!layout) return null;
    return {
        layoutId: num(layout.layout_id || layout.layoutId),
        name: String(layout.name || ''),
        active: !!layout.active,
        hasSavedLayout: !!layout.has_saved_layout || !!layout.hasSavedLayout,
        lastSaveAt: num(layout.last_save_at || layout.lastSaveAt),
        version: num(layout.version),
        furnitures: (layout.furnitures || []).map(furnitureDto),
    };
}
function furnitureDto(f: any) {
    const itemId = num(f.item_id || f.itemId);
    const info = describe.item(itemId);
    const skin = f.skin ? describe.furnitureSkin(f.skin.skin_id ?? f.skin.skinId) : null;
    const grid = require('../../config/restaurant-config').getFurnitureGrid(itemId);
    return {
        instanceId: num(f.instance_id || f.instanceId),
        itemId,
        name: info.name,
        image: info.image,
        level: num(f.level),
        furnitureType: grid?.type || '',
        gridWidth: grid?.width || 1,
        gridHeight: grid?.height || 1,
        placeLayer: grid?.placeLayer ?? 0,
        directionMask: grid?.directionMask ?? 15,
        placement: f.placement ? {
            zoneId: num(f.placement.zone_id ?? f.placement.zoneId),
            positionX: num(f.placement.position_x ?? f.placement.positionX),
            positionY: num(f.placement.position_y ?? f.placement.positionY),
            direction: toNum(f.placement.direction),
        } : null,
        skin: skin ? { skinId: skin.skinId, furnitureId: skin.furnitureId, name: skin.name, image: skin.image } : null,
        buffs: (f.buffs || []).map(buffDto),
    };
}
function expansionDto(e: any) {
    if (!e) return null;
    return { x: num(e.x), y: num(e.y), count: num(e.count) };
}
function scoreDto(s: any) {
    if (!s) return null;
    return {
        totalScore: num(s.total_score ?? s.totalScore),
        furnitureScore: num(s.furniture_score ?? s.furnitureScore),
        expansionScore: num(s.expansion_score ?? s.expansionScore),
        skinScore: num(s.skin_score ?? s.skinScore),
        decorLevel: num(s.decor_level ?? s.decorLevel),
        nextDecorLevelScore: num(s.next_decor_level_score ?? s.nextDecorLevelScore),
    };
}

module.exports = {
    error, num, int64, itemDto,
    restaurantDto, dishSlotDto, orderDto, staffDto, buffDto, profileDto,
    socialViewDto, layoutDto, furnitureDto, expansionDto, scoreDto,
    types, getServerTimeSec, toNum,
};
