export {};

/**
 * 餐厅 DTO 的名称/图标解析。
 *
 * 餐厅的菜品（190xxxx）、食材（400xx）、家具（180xxxxx）属于另一套 ID 空间，
 * 不能直接落在通用 ItemInfo 上；这里集中查 restaurant-config 的静态表，
 * 未命中再回落到通用物品表。所有 dto 保留原始 id，同时附加 name/image，
 * 前端可像农场一样显示名称与官方图片。
 */

const rc = require('../../config/restaurant-config');
const { getItemById, getItemImageById } = require('../../config/gameConfig');

interface Resolved { name: string, image: string }

function num(value: any): number {
    const v = Number(value);
    return Number.isFinite(v) ? v : 0;
}

/** 菜品（菜品槽位/订单/菜谱/偷吃/学习）。 */
function dish(dishId: number | string): Resolved {
    const id = num(dishId);
    if (!id) return { name: '', image: '' };
    const cfg = rc.getDishById(id);
    if (cfg) return { name: cfg.name, image: cfg.image || '' };
    return { name: `菜品 ${id}`, image: '' };
}

/** 食材。 */
function ingredient(ingredientId: number | string): Resolved {
    const id = num(ingredientId);
    if (!id) return { name: '', image: '' };
    const cfg = rc.getIngredientById(id);
    if (cfg) return { name: cfg.name, image: cfg.image || '' };
    const fallback = getItemById(id);
    if (fallback) return { name: fallback.name || '', image: getItemImageById(id) || '' };
    return { name: `食材 ${id}`, image: '' };
}

/** 餐厅物品（家具物品 / 其他落 RSTItemInfo 的编号）。 */
function restaurantItem(itemId: number | string): Resolved {
    const id = num(itemId);
    if (!id) return { name: '', image: '' };
    const cfg = rc.getRestaurantItemById(id);
    if (cfg) return { name: cfg.name, image: cfg.image || '' };
    const fallback = getItemById(id);
    if (fallback) return { name: fallback.name || '', image: getItemImageById(id) || '' };
    return { name: `物品 ${id}`, image: '' };
}

/** 家具（家具编号：180xxxxx）。 */
function furniture(furnitureId: number | string): Resolved {
    const id = num(furnitureId);
    if (!id) return { name: '', image: '' };
    const cfg = rc.getFurnitureById(id);
    if (cfg) {
        // 家具表本身没有图片字段；家具物品的图标在 RSTItemInfo.items 里（同编号）
        const itemCfg = rc.getRestaurantItemById(id);
        return { name: cfg.name || itemCfg?.name || cfg.type || `家具 ${id}`, image: itemCfg?.image || '' };
    }
    const item = rc.getRestaurantItemById(id);
    if (item) return { name: item.name, image: item.image || '' };
    return { name: `家具 ${id}`, image: '' };
}

/** 家具皮肤：返回皮肤图片和所属家具名称。 */
function furnitureSkin(skinId: number | string) {
    const id = num(skinId);
    if (!id) return { skinId: 0, furnitureId: 0, name: '', image: '' };
    const cfg = rc.getFurnitureSkinById(id);
    if (!cfg) return { skinId: id, furnitureId: 0, name: '', image: '' };
    const fur = rc.getFurnitureById(cfg.furnitureId);
    return {
        skinId: id,
        furnitureId: cfg.furnitureId,
        name: fur?.name || fur?.type || `家具 ${cfg.furnitureId}`,
        image: cfg.image || '',
    };
}

/** 通用：先查餐厅物品表再落通用物品表。 */
function item(itemId: number | string): Resolved {
    const id = num(itemId);
    if (!id) return { name: '', image: '' };
    const r = restaurantItem(id);
    if (!r.name.startsWith('物品 ')) return r;
    return { name: r.name, image: r.image };
}

module.exports = { dish, ingredient, restaurantItem, furniture, furnitureSkin, item };
