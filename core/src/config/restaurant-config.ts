export {};

/**
 * QQ 餐厅静态配置查询（菜品 / 食材 / 家具 / 物品）。
 *
 * 数据来自官方 rstRes 配置表（RSTRestaurantDish / RSTRestaurantIngredient /
 * RSTRestaurantFurniture / RSTRestaurantFurnitureSkin / RSTItemInfo），
 * 由 scripts/extract-restaurant-config.js 解出并固化在
 * src/gameConfig/restaurant/RestaurantConfig.json；图片在
 * web/public/restaurant/assets/（清单 restaurant-assets.json 带来源 URL 与 sha256）。
 *
 * 与 game 的 ItemInfo 不同：餐厅菜品/家具是另一套 ID 空间（190xxxx / 180xxxxx），
 * 不能只查 getItemById，必须先查这里的餐厅表，再回落通用物品表。
 */

const fs = require('node:fs');
const { getResourcePath } = require('./runtime-paths');

interface DishConfig { id: number, name: string, type: string, cuisineId: number, exp: number, sellPrice: number, description: string, icon: string, image: string }
interface IngredientConfig { id: number, name: string, type: number, image: string }
interface FurnitureConfig { id: number, type: string, score: number, width: number, height: number, name: string, icon: string }
interface FurnitureSkinConfig { id: number, furnitureId: number, image: string }
interface ItemConfig { name: string, icon: string, image: string }
interface RestaurantConfigFile {
    dishes: DishConfig[]
    ingredients: IngredientConfig[]
    cuisines: { id: number, name: string }[]
    furnitures: FurnitureConfig[]
    furnitureSkins: FurnitureSkinConfig[]
    items: Record<string, ItemConfig>
}

let loaded: {
    dishes: Map<number, DishConfig>,
    ingredients: Map<number, IngredientConfig>,
    cuisines: Map<number, string>,
    furnitures: Map<number, FurnitureConfig>,
    furnitureSkins: Map<number, FurnitureSkinConfig>,
    items: Map<number, ItemConfig>,
} | null = null;

function ensureLoaded() {
    if (loaded) return loaded;
    const file = getResourcePath('gameConfig', 'restaurant', 'RestaurantConfig.json');
    const raw: RestaurantConfigFile = JSON.parse(fs.readFileSync(file, 'utf8'));
    loaded = {
        dishes: new Map((raw.dishes || []).map(d => [Number(d.id), d])),
        ingredients: new Map((raw.ingredients || []).map(g => [Number(g.id), g])),
        cuisines: new Map((raw.cuisines || []).map(c => [Number(c.id), c.name])),
        furnitures: new Map((raw.furnitures || []).map(f => [Number(f.id), f])),
        furnitureSkins: new Map((raw.furnitureSkins || []).map(s => [Number(s.id), s])),
        items: new Map(Object.entries(raw.items || {}).map(([id, v]) => [Number(id), v])),
    };
    return loaded;
}

/** 菜品：{ name, type, image, cuisineName, exp, sellPrice, description } 或 null */
function getDishById(dishId: number | string) {
    const d = ensureLoaded().dishes.get(Number(dishId));
    if (!d) return null;
    return {
        id: d.id,
        name: d.name,
        type: d.type,
        cuisineId: d.cuisineId,
        cuisineName: ensureLoaded().cuisines.get(d.cuisineId) || '',
        image: d.image || '',
        exp: d.exp,
        sellPrice: d.sellPrice,
        description: d.description || '',
    };
}

function getDishName(dishId: number | string): string {
    return getDishById(dishId)?.name || '';
}

function getCuisineName(cuisineId: number | string): string {
    return ensureLoaded().cuisines.get(Number(cuisineId)) || '';
}

function getIngredientById(ingredientId: number | string) {
    const g = ensureLoaded().ingredients.get(Number(ingredientId));
    if (!g) return null;
    return { id: g.id, name: g.name, type: g.type, image: g.image || '' };
}

function getFurnitureById(furnitureId: number | string) {
    const f = ensureLoaded().furnitures.get(Number(furnitureId));
    if (!f) return null;
    return { id: f.id, type: f.type, score: f.score, width: f.width, height: f.height, name: f.name || '', image: '' };
}

function getFurnitureSkinById(skinId: number | string) {
    const s = ensureLoaded().furnitureSkins.get(Number(skinId));
    if (!s) return null;
    return { id: s.id, furnitureId: s.furnitureId, image: s.image || '' };
}

/** 餐厅物品（家具物品 / 编号 180xxxxx 等）：{ name, image } 或 null */
function getRestaurantItemById(itemId: number | string) {
    const it = ensureLoaded().items.get(Number(itemId));
    if (!it) return null;
    return { id: Number(itemId), name: it.name, image: it.image || '', icon: it.icon || '' };
}

module.exports = {
    getDishById,
    getDishName,
    getCuisineName,
    getIngredientById,
    getFurnitureById,
    getFurnitureSkinById,
    getRestaurantItemById,
};
