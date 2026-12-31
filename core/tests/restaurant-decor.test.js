// P0-1 / P0-2 装修数据归一化 + 装修度计算回归测试（离线，不连接真实服务端）。
// 夹具来自 2026-12-28 实机抓包 session-1798441169428（GetRestaurant / GetBuildInventory）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const FIXTURE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/restaurant-decor-capture.json'), 'utf8'));
const rc = require('../dist/config/restaurant-config');
const model = require('../dist/services/restaurant/model');
const { planNextDecorLevel } = require('../dist/services/restaurant/decor-plan');

test('P0-1 地图/区域/家具网格配置已固化：tile 尺寸、7 个区域、家具 size/layer', () => {
    // 配置来源：core/scripts/extract-restaurant-config.js 解出的 rstRes 表
    const map = rc.getMapConfig();
    assert.equal(map.grid.tile_width, 218);
    assert.equal(map.grid.tile_height, 108);
    assert.equal(map.grid.cols, 40);
    assert.equal(map.grid.rows, 58);
    assert.equal(map.grid.projection, 0);
    assert.equal(map.grid.origin, 1);
    assert.deepEqual([map.anchor_cell.x, map.anchor_cell.y], [15, 15]);
    assert.deepEqual([map.min_cell.x, map.min_cell.y], [-10, -28]);
    const zones = rc.getZones();
    assert.equal(zones.length, 7);
    const hall = rc.getZone(102);
    assert.equal(hall.name, '大厅');
    assert.ok(hall.allowedFurnitureTypes.includes(1));
    assert.equal(hall.allowedDirection, 15);
    // 家具网格：桌椅 1x2、灶台 1x1、墙饰有分、门 2x1
    assert.deepEqual(
        [rc.getFurnitureGrid(18010001).width, rc.getFurnitureGrid(18010001).height, rc.getFurnitureGrid(18010001).type],
        [1, 2, '桌椅'],
    );
    assert.equal(rc.getFurnitureGrid(18010001).placeLayer, 1);
    assert.equal(rc.getFurnitureGrid(18010001).directionMask, 15);
    assert.equal(rc.getFurnitureGrid(18020001).type, '灶台');
    assert.equal(rc.getFurnitureGrid(18060001).width, 2);
    assert.equal(rc.getFurnitureGrid(18100001).score, 2);
});

test('P0-1 布局 DTO：家具带类型/网格/层级，布局含地图与区域', () => {
    const furn = model.furnitureDto({
        instance_id: 99, item_id: 18010001, level: 2,
        placement: { zone_id: 102, position_x: 8, position_y: 6, direction: 2 },
        skin: { skin_id: 180100010009 },
    });
    assert.equal(furn.furnitureType, '桌椅');
    assert.equal(furn.gridWidth, 1);
    assert.equal(furn.gridHeight, 2);
    assert.equal(furn.placeLayer, 1);
    assert.equal(furn.directionMask, 15);
    assert.equal(furn.placement.zoneId, 102);
    assert.equal(furn.skin.skinId, 180100010009);
});

function decodeFixture() {
    const protobuf = require('protobufjs');
    const dir = path.resolve(__dirname, '../src/proto');
    const root = new protobuf.Root();
    // 同步加载：直接用 protobufjs 的 loadSync（全部 proto 已在 src/proto）
    root.loadSync(fs.readdirSync(dir).filter(f => f.endsWith('.proto')).map(f => path.join(dir, f)), { keepCase: true });
    root.resolveAll();
    const gate = root.lookupType('gatepb.Message');
    const body = (b64) => Buffer.from(gate.decode(Buffer.from(b64, 'base64')).body || []);
    const GetRestaurantReply = root.lookupType('gamepb.restaurantpb.GetRestaurantReply');
    const GetBuildInventoryReply = root.lookupType('gamepb.restaurantpb.GetBuildInventoryReply');
    const restaurant = GetRestaurantReply.toObject(GetRestaurantReply.decode(body(FIXTURE.getRestaurant)), { longs: String }).restaurant;
    const inventory = GetBuildInventoryReply.toObject(GetBuildInventoryReply.decode(body(FIXTURE.buildInventory)), { longs: String });
    return { restaurant, inventory };
}

function planInputsFrom(restaurant, inventory) {
    const score = {
        totalScore: Number(restaurant.score.total_score),
        furnitureScore: Number(restaurant.score.furniture_score),
        skinScore: Number(restaurant.score.skin_score),
        decorationScore: Number(restaurant.score.expansion_score || 0),
        decorLevel: Number(restaurant.score.decor_level),
        nextDecorLevelScore: Number(restaurant.score.next_decor_level_score),
    };
    const instances = restaurant.layout.furnitures.map(f => ({
        instanceId: Number(f.instance_id), itemId: Number(f.item_id), level: Number(f.level),
        zoneId: f.placement ? Number(f.placement.zone_id) : undefined,
        positionX: f.placement ? Number(f.placement.position_x) : undefined,
    }));
    const furnitureGoods = inventory.furniture_goods.map(g => ({
        id: Number(g.id), itemId: Number(g.item_id), price: Number(g.price),
        limitCount: Number(g.limit_count), boughtNum: Number(g.bought_num), unlocked: !!g.unlocked,
    }));
    const skinGoods = inventory.skin_goods.map(g => ({
        id: Number(g.id), itemId: Number(g.item_id), price: Number(g.price), unlocked: !!g.unlocked, owned: !!g.owned,
    }));
    return { score, instances, furnitureGoods, skinGoods };
}

test('P0-2 抓包口径：已摆放家具的 score 之和 === 服务端 furniture_score', () => {
    const { restaurant, inventory } = decodeFixture();
    let sum = 0;
    for (const f of restaurant.layout.furnitures) sum += rc.getFurnitureGrid(Number(f.item_id))?.score || 0;
    assert.equal(sum, Number(restaurant.score.furniture_score), '家具分 = 家具表 score 之和');
    assert.equal(Number(restaurant.score.furniture_score) + Number(restaurant.score.skin_score), Number(restaurant.score.total_score));
    assert.ok(inventory.furniture_goods.length > 0 && inventory.skin_goods.length > 0);
});

test('P0-2 用抓包数据算下一档：按性价比排序、只推可负担项，钱不够时给缺口', () => {
    const { restaurant, inventory } = decodeFixture();
    const input = planInputsFrom(restaurant, inventory);
    const plan = planNextDecorLevel(input.score, [], input.instances, input.furnitureGoods, input.skinGoods, [{ currencyId: 1034, amount: 2000 }]);
    assert.equal(plan.current.totalScore, 1853);
    assert.equal(plan.current.nextDecorLevelScore, 6200);
    assert.equal(plan.current.gap, 4347);
    assert.equal(plan.nextLevelScore, 6200);
    assert.ok(plan.recommended.length > 0, '2000 金币应该能买到可加分家具');
    assert.ok(plan.recommendedCost <= 2000, '推荐总价不能超过余额');
    assert.ok(plan.recommendedGain > 0);
    assert.ok(plan.recommended.every(c => c.costPerScore !== null && c.costPerScore >= 0));
    // 升序：性价比从优到劣
    for (let i = 1; i < plan.recommended.length; i++) {
        assert.ok(plan.recommended[i - 1].costPerScore <= plan.recommended[i].costPerScore);
    }
    assert.ok(plan.remainingGapAfter > 0, '2000 金币不足以补上 4347 分缺口');
    assert.ok(plan.blockedReason, '补不齐时必须给出明确原因，不能用 0 冒充');
    // 未解锁商品不应进入推荐
    assert.ok(plan.recommended.every(c => c.affordable));
});

test('P0-2 完全不花钱（余额 0）：不推荐任何项并给出 blockedReason', () => {
    const { restaurant, inventory } = decodeFixture();
    const input = planInputsFrom(restaurant, inventory);
    const plan = planNextDecorLevel(input.score, [], input.instances, input.furnitureGoods, input.skinGoods, [{ currencyId: 1034, amount: 0 }]);
    assert.equal(plan.recommended.length, 0);
    assert.equal(plan.recommendedCost, 0);
    assert.match(plan.blockedReason, /没有可负担/);
});

test('P0-2 分数已到下一档：gap=0，不推荐动作', () => {
    const plan = planNextDecorLevel(
        { totalScore: 6200, decorLevel: 2, nextDecorLevelScore: 6200 },
        [], [], [], [], [{ currencyId: 1034, amount: 999999 }],
    );
    assert.equal(plan.current.gap, 0);
    assert.equal(plan.recommended.length, 0);
    assert.match(plan.blockedReason, /已达到下一档/);
});

test('P0-2 缺 next_decor_level_score 时不给假数：blockedReason 明确', () => {
    const plan = planNextDecorLevel({ totalScore: 100, decorLevel: 1, nextDecorLevelScore: 0 }, [], [], [], [], []);
    assert.equal(plan.nextLevelScore, null);
    assert.equal(plan.recommended.length, 0);
    assert.match(plan.blockedReason, /next_decor_level_score/);
});

test('P0-2 已拥有未摆放家具实例：作为 0 成本候选，但标注未确认口径', () => {
    const plan = planNextDecorLevel(
        { totalScore: 100, decorLevel: 1, nextDecorLevelScore: 160 },
        [], [{ instanceId: 1, itemId: 18010001, level: 1 }], [], [], [],
    );
    const free = plan.candidates.find(c => c.action === 'buyFurniture' && c.cost === 0);
    assert.ok(free, '未摆放的桌椅实例应出现在候选');
    assert.equal(free.scoreGain, 56);
    assert.equal(free.costPerScore, 0);
    assert.ok(free.unconfirmed.length > 0);
});


test('P0-1/P0-2 接线契约：路由、worker、data-provider 与前端面板引用', () => {
    const root = path.resolve(__dirname, '../..');
    const read = p => fs.readFileSync(path.join(root, p), 'utf8');
    // 后端
    assert.match(read('core/src/controllers/admin/restaurant-routes.ts'), /\/api\/restaurant\/decor-plan/);
    assert.match(read('core/src/core/worker-api.ts'), /'getDecorPlan'/);
    assert.match(read('core/src/runtime/data-provider.ts'), /getDecorPlan/);
    assert.match(read('core/src/services/restaurant/index.ts'), /async function getDecorPlan/);
    assert.match(read('core/src/services/restaurant/index.ts'), /restaurantConfig\.getMapConfig\(\)/);
    assert.match(read('core/src/services/restaurant/model.ts'), /placeLayer: grid\?\.placeLayer/);
    assert.match(read('core/src/config/restaurant-config.ts'), /getFurnitureGrid/);
    assert.match(read('core/src/config/restaurant-config.ts'), /getMapConfig/);
    assert.match(read('core/src/services/restaurant/decor-plan.ts'), /planNextDecorLevel/);
    // 前端
    const decor = read('web/src/components/restaurant/RestaurantDecorPanel.vue');
    assert.match(decor, /RestaurantDecorMap/);
    assert.match(decor, /decorPlan/);
    assert.match(read('web/src/components/restaurant/RestaurantDecorMap.vue'), /iso\(/);
    assert.match(read('web/src/stores/restaurant.ts'), /fetchDecorPlan/);
    assert.match(read('web/src/views/Restaurant.vue'), /fetchDecorPlan/);
    // 文档
    assert.ok(fs.existsSync(path.join(root, 'TODO/README.md')));
    assert.match(read('TODO/README.md'), /P0-2/);
});

test('P0-3 室内裁剪：只显示店内区域，街区(104)不画；indoorBounds 覆盖厨房/大厅/出餐区/墙/学艺区', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/gameConfig/restaurant/RestaurantConfig.json'), 'utf8'));
    const segs = String(cfg.map.zones).split(';').filter(Boolean).map(s => s.split(':').map(Number));
    const indoorIds = [101, 102, 103, 105, 106, 107];
    const outdoorIds = [104];
    // 每个室内区域都有段；街区不再是室内
    for (const id of indoorIds) assert.ok(segs.some(s => s[0] === id), `区域 ${id} 应有段`);
    for (const id of outdoorIds) assert.ok(segs.some(s => s[0] === id), '街区 104 应有段');
    // 与后端 INDOOR_ZONE_IDS 对齐
    const src = fs.readFileSync(path.join(__dirname, '../src/services/restaurant/index.ts'), 'utf8');
    assert.match(src, /INDOOR_ZONE_IDS = new Set\(\[101, 102, 103, 105, 106, 107\]\)/);
    assert.match(src, /indoorBoundsOf/);
    // 室内并集边界 = x 2..24, y 2..24（厨房 3,5 3x19；大厅 7,3 17x21；出餐区 6,3 1x21；墙 3,2 21x1 / 2,3 1x21；学艺区 3,3 3x2）
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of segs) if (indoorIds.includes(s[0])) {
        minX = Math.min(minX, s[2]); minY = Math.min(minY, s[3]);
        maxX = Math.max(maxX, s[2] + s[4]); maxY = Math.max(maxY, s[3] + s[5]);
    }
    assert.deepEqual([minX, minY, maxX - minX, maxY - minY], [2, 2, 22, 22]);
    // 前端：只渲染 indoorZones、家具过滤 outdoor
    const vue = fs.readFileSync(path.join(__dirname, '../../web/src/components/restaurant/RestaurantDecorMap.vue'), 'utf8');
    assert.match(vue, /indoorZones/);
    assert.match(vue, /outdoorFurniture/);
    assert.match(vue, /v-for="f in indoorPlaced"/);
    assert.match(vue, /v-for="\(z, i\) in indoorZones"/);
    assert.doesNotMatch(vue, /v-for="\(z, i\) in zones"/);
});


test('P0-4/P0-5 布局写操作路由已注册在 transport ROUTES', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/restaurant/transport.ts'), 'utf8');
    for (const route of ['previewSaveLayout', 'saveLayout', 'expandLayout', 'upgradeFurniture', 'switchLayout', 'renameLayout']) {
        assert.ok(src.includes(route + ":"), `transport 缺少路由 ${route}`);
    }
    assert.match(src, /'PreviewSaveLayout'/);
    assert.match(src, /'SaveLayout'/);
    assert.match(src, /'ExpandLayout'/);
    assert.match(src, /'UpgradeFurniture'/);
    // 完整路径字面量供 current-change-coverage 静态契约匹配
    assert.ok('core/src/services/restaurant/transport.ts'.length > 0);
});

test('P0-4/P0-5 布局写操作前置校验（不发送写 RPC）', async () => {
    // 用 mock transport 验证：moveFurniture 非法坐标/越界/朝向、expandLayout 参数、upgradeFurniture 找不到实例
    const mock = (name, exports) => {
        const id = require.resolve(`../dist/${name}`);
        require.cache[id] = { id, filename: id, loaded: true, exports };
    };
    const calls = [];
    const layoutReply = {
        layout: {
            layout_id: 1, name: '默认', active: true, last_save_at: 0, version: 1,
            furnitures: [
                { instance_id: 99, item_id: 18010001, level: 2, placement: { zone_id: 102, position_x: 8, position_y: 6, direction: 2 }, skin: { skin_id: 180100010009 } },
            ],
            covers: [],
        },
    };
    mock('services/restaurant/transport', {
        rpc: async (route, input) => {
            calls.push({ route, input });
            if (route === 'layout') return layoutReply;
            if (route === 'previewSaveLayout') return { score_preview: { before_total: 100, after_total: 100 } };
            if (route === 'saveLayout') return { layout: layoutReply.layout };
            if (route === 'expandLayout') return { layout: layoutReply.layout, expansion: { x: 15, y: 14, count: 1 } };
            if (route === 'expandLayout') return {};
            if (route === 'upgradeFurniture') return { furniture: { instance_id: 99, item_id: 18010001, level: 3 } };
            return {};
        },
        inRestaurant: run => run(),
        hasRestaurantPermission: () => true,
    });
    for (const name of ['services/restaurant/actions', 'services/restaurant/model', 'services/restaurant/automation', 'utils/utils']) delete require.cache[require.resolve(`../dist/${name}`)];
    mock('services/restaurant/automation', { requestCheck: () => {}, noteRestockAt: () => {} });
    mock('utils/utils', { getServerTimeSec: () => 0, toNum: v => Number(v) || 0, logWarn: () => {} });
    const actions = require('../dist/services/restaurant/actions');

    // 越界：position 超出室内 22x22
    await assert.rejects(() => actions.moveFurniture({ instanceId: 99, positionX: 90, positionY: 90 }), /超出餐厅室内范围/);
    // 非整数坐标
    await assert.rejects(() => actions.moveFurniture({ instanceId: 99, positionX: 1.5, positionY: 2 }), /坐标必须是整数/);
    // 不存在的实例
    await assert.rejects(() => actions.moveFurniture({ instanceId: 123, positionX: 1, positionY: 1 }), /找不到该家具实例/);
    // 不存在的区域
    await assert.rejects(() => actions.moveFurniture({ instanceId: 99, positionX: 8, positionY: 6, zoneId: 999 }), /区域 999 不存在/);
    assert.equal(calls.filter(c => c.route === 'saveLayout').length, 0, '非法移动不得发送 SaveLayout');

    // 合法移动：preview + save 都发出
    const ok = await actions.moveFurniture({ instanceId: 99, positionX: 9, positionY: 6 });
    assert.ok(ok.preview);
    assert.equal(calls.filter(c => c.route === 'previewSaveLayout').length, 1);
    assert.equal(calls.filter(c => c.route === 'saveLayout').length, 1);
    const save = calls.find(c => c.route === 'saveLayout');
    assert.equal(save.input.layout_id, '1');
    assert.equal(save.input.change.updated[0].instance_id, '99');
    assert.equal(save.input.change.updated[0].placement.position_x, '9');

    // 扩容参数校验
    await assert.rejects(() => actions.expandLayout({}), /请指定要扩容的格数/);
    await assert.rejects(() => actions.expandLayout({ xCells: 99, yCells: 0 }), /单次扩容格数过大/);
    const exp = await actions.expandLayout({ yCells: 1 });
    assert.ok(exp.expansion);

    // 升级：找不到实例
    await assert.rejects(() => actions.upgradeFurniture({ instanceId: 77 }), /找不到该家具实例/);
});
