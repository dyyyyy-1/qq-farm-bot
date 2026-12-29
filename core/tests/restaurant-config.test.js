// 餐厅配置与 DTO 名称/图标回归测试（离线）：
// - RestaurantConfig.json 覆盖菜品/食材/家具/物品名，且图片文件与清单 sha256 一致
// - describe/model 把菜品/家具/物品的 id 转成名称与图片路径
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');
const readJson = p => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

test('餐厅配置表：菜品/食材/家具/物品名称已固化，且图片路径指向存在的文件', () => {
    const cfg = readJson('core/src/gameConfig/restaurant/RestaurantConfig.json');
    assert.ok(cfg.dishes.length > 400, '菜品应有 400+ 条');
    assert.ok(cfg.furnitureSkins.length > 100);
    assert.ok(Object.keys(cfg.items).length > 150);
    const dish = cfg.dishes.find(d => d.id === 1903005);
    assert.equal(dish.name, '黄埔炒蛋');
    assert.equal(dish.image, '/restaurant/assets/dish_1903005.png');
    const side = cfg.dishes.find(d => d.id === 1900406);
    assert.equal(side.name, '茉莉花茶');
    const item = cfg.items['18080012'];
    assert.equal(item.name, '藤编叶纹地毯');
    assert.ok(item.image.endsWith('item_18080012.png'));
    // 图片文件存在
    for (const rel of [dish.image, item.image]) {
        const file = path.join(ROOT, 'web/public', rel.replace(/^\//, ''));
        assert.ok(fs.existsSync(file), `缺少图片 ${rel}`);
    }
});

test('餐厅素材清单：每个文件的 sha256 与本地文件一致，全部文件都在磁盘上', () => {
    const manifest = readJson('core/src/gameConfig/restaurant/restaurant-assets.json');
    assert.ok(manifest.length > 500);
    for (const entry of manifest) {
        const file = path.join(ROOT, 'web/public/restaurant/assets', entry.file);
        assert.ok(fs.existsSync(file), `缺少素材 ${entry.file}`);
        const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        assert.equal(sha, entry.sha256, `${entry.file} sha256 不匹配`);
        assert.match(entry.url, /^https:\/\/cdn-resource\.nqf\.qq\.com\//);
    }
});

test('describe：菜品、食材、家具、物品按 id 返回名称与图片', () => {
    const describe = require('../dist/services/restaurant/describe');
    const dish = describe.dish(1903005);
    assert.equal(dish.name, '黄埔炒蛋');
    assert.equal(dish.image, '/restaurant/assets/dish_1903005.png');
    const ingredient = describe.ingredient(40002);
    assert.equal(ingredient.name, '白萝卜');
    const furniture = describe.furniture(18080012);
    assert.equal(furniture.name, '藤编叶纹地毯');
    const skin = describe.furnitureSkin(180100010001);
    assert.ok(skin.image.endsWith('furniture_180100010001.png'));
    assert.ok(skin.name);
});

test('model：槽位/订单带菜品名与图片，家具 DTO 带家具名', () => {
    const model = require('../dist/services/restaurant/model');
    const slot = model.dishSlotDto({ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1903005, remaining: 10, capacity: 100 });
    assert.equal(slot.dishName, '黄埔炒蛋');
    assert.equal(slot.dishImage, '/restaurant/assets/dish_1903005.png');
    const order = model.orderDto({ order_id: 1, place_id: 2, main_dish_id: 1903005, side_dish_id: 1900406 });
    assert.equal(order.mainDishName, '黄埔炒蛋');
    assert.equal(order.sideDishName, '茉莉花茶');
    const furn = model.furnitureDto({ instance_id: 1, item_id: 18080012, level: 1 });
    assert.equal(furn.name, '藤编叶纹地毯');
    assert.ok(furn.image.endsWith('item_18080012.png'));
});

test('餐厅动作模块仍导出统一入口（手工与自动化共用）', () => {
    const source = fs.readFileSync(path.join(ROOT, 'core/src/services/restaurant/actions.ts'), 'utf8');
    assert.match(source, /operateRestaurantAction/);
    assert.match(source, /describe\.dish/);
    const indexSource = fs.readFileSync(path.join(ROOT, 'core/src/services/restaurant/index.ts'), 'utf8');
    assert.match(indexSource, /name: dishInfo\.name/);
    assert.match(indexSource, /cuisineName/);
    const modelSource = fs.readFileSync(path.join(ROOT, 'core/src/services/restaurant/model.ts'), 'utf8');
    assert.match(modelSource, /dishName: info\.name/);
    const describeSource = fs.readFileSync(path.join(ROOT, 'core/src/services/restaurant/describe.ts'), 'utf8');
    assert.match(describeSource, /furnitureSkin/);
    for (const panel of ['RestaurantRecipePanel', 'RestaurantWorkPanel', 'RestaurantWarehousePanel', 'RestaurantDecorPanel', 'RestaurantOpPanel']) {
        const source = fs.readFileSync(path.join(ROOT, 'web/src/components/restaurant', `${panel}.vue`), 'utf8');
        assert.ok(source.includes('image') || source.includes('Image'), `${panel} 需要展示图片字段`);
    }
    // 装修面板单独校验（图片 + 皮肤名）
    const decor = fs.readFileSync(path.join(ROOT, 'web/src/components/restaurant/RestaurantDecorPanel.vue'), 'utf8');
    assert.match(decor, /skin\?\.image/);
    const recipe = fs.readFileSync(path.join(ROOT, 'web/src/components/restaurant/RestaurantRecipePanel.vue'), 'utf8');
    assert.match(recipe, /row\.image/);
    const warehouse = fs.readFileSync(path.join(ROOT, 'web/src/components/restaurant/RestaurantWarehousePanel.vue'), 'utf8');
    assert.match(warehouse, /g\.image/);
    const work = fs.readFileSync(path.join(ROOT, 'web/src/components/restaurant/RestaurantWorkPanel.vue'), 'utf8');
    assert.match(work, /d\.dishImage/);
});

test('提取脚本存在：餐厅配置表与图片可离线复现', () => {
    const script = fs.readFileSync(path.join(ROOT, 'core/scripts/extract-restaurant-config.js'), 'utf8');
    assert.match(script, /NQF_SHANGXIANDAMAI_#2026_SECURE/);
    assert.match(script, /RestaurantConfig\.json/);
    const configSource = fs.readFileSync(path.join(ROOT, 'core/src/config/restaurant-config.ts'), 'utf8');
    assert.match(configSource, /getDishById/);
});

test('未知 id 仍保留原始数字回退（不抛错）', () => {    const describe = require('../dist/services/restaurant/describe');
    assert.equal(describe.dish(99999999).name, '菜品 99999999');
    assert.equal(describe.dish(99999999).image, '');
    assert.equal(describe.furniture(99999999).name, '家具 99999999');
});
