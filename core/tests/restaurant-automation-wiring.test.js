// QQ 餐厅自动化开关接线测试：
// 默认全部关闭、配置白名单可保存回读、worker 调度接入、设置页与餐厅页有对应入口。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { DEFAULT_ACCOUNT_CONFIG, ALLOWED_AUTOMATION_KEYS, normalizeAccountConfig } = require('../dist/config/account-config-rules');
const { RESTAURANT_AUTOMATION_DEFAULTS, normalizeRestaurantSetting, isRestaurantActionActive } = require('../dist/config/restaurant-automation');

const ROOT = path.resolve(__dirname, '../..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const KEYS = ['restaurant_enabled', 'restaurant_auto_restock', 'restaurant_auto_checkout', 'restaurant_auto_layout'];

test('餐厅开关已进自动化白名单，保存后可原样回读', () => {
    for (const key of KEYS) {
        assert.ok(ALLOWED_AUTOMATION_KEYS.has(key), `${key} 必须在 ALLOWED_AUTOMATION_KEYS 中`);
        assert.equal(typeof DEFAULT_ACCOUNT_CONFIG.automation[key], 'boolean');
        const on = normalizeAccountConfig({ automation: { [key]: true } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(on.automation[key], true);
        const off = normalizeAccountConfig({ automation: { [key]: false } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
        assert.equal(off.automation[key], false);
    }
});

test('餐厅开关默认关闭：补货与结账都要用户主动开启', () => {
    assert.equal(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_auto_restock, false);
    assert.equal(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_auto_checkout, false);
    assert.equal(RESTAURANT_AUTOMATION_DEFAULTS.restaurant_auto_layout, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.restaurant_auto_restock, false);
    assert.equal(DEFAULT_ACCOUNT_CONFIG.automation.restaurant_auto_checkout, false);
});

test('巡查间隔归一化：最小 5 分钟、最大 1440 分钟', () => {
    assert.equal(normalizeRestaurantSetting('restaurant_check_minutes', 1), 5);
    assert.equal(normalizeRestaurantSetting('restaurant_check_minutes', 99999), 1440);
    assert.equal(normalizeRestaurantSetting('restaurant_check_minutes', 'abc'), RESTAURANT_AUTOMATION_DEFAULTS.restaurant_check_minutes);
    const saved = normalizeAccountConfig({ automation: { restaurant_check_minutes: 30 } }, DEFAULT_ACCOUNT_CONFIG, 'patch');
    assert.equal(saved.automation.restaurant_check_minutes, 30);
});

test('餐厅总开关关闭时任何自动动作都不执行', () => {
    const auto = { restaurant_enabled: false, restaurant_auto_restock: true, restaurant_auto_checkout: true };
    assert.equal(isRestaurantActionActive(auto, 'restock'), false);
    assert.equal(isRestaurantActionActive(auto, 'checkout'), false);
    const on = { restaurant_enabled: true, restaurant_auto_restock: true, restaurant_auto_checkout: false };
    assert.equal(isRestaurantActionActive(on, 'restock'), true);
    assert.equal(isRestaurantActionActive(on, 'checkout'), false);
});

test('worker 调度接入餐厅例程，且配置变化与登录成功时会重排', () => {
    const worker = read('core/src/core/worker.ts');
    assert.match(worker, /require\('\.\.\/services\/restaurant\/automation'\)/);
    assert.match(worker, /function runRestaurantRoutine/);
    assert.match(worker, /restaurantAutomation\.nextRunAt\(\)/);
    // 新调度：餐厅例程在场景互斥锁里串行执行（farm/friend/ranch/restaurant 不能同时轮询）
    assert.match(worker, /runInSceneSession\('restaurant', \(\) => runRestaurantRoutine\(false\)\)/);
    assert.match(worker, /restaurantNextRunAt\(\),/);
    assert.match(worker, /key\.startsWith\('restaurant_'\)/);
    assert.match(worker, /if \(restaurantChanged\) restaurantAutomation\.resetSchedule\(\);/);
});

test('餐厅配置模块与接口均接线到 config/restaurant-automation', () => {
    const rules = read('core/src/config/account-config-rules.ts');
    assert.match(rules, /config\/restaurant-automation|\.\/restaurant-automation/);
    assert.ok(rules.includes('config/restaurant-automation') || rules.includes('./restaurant-automation'), 'account-config-rules 必须引用 config/restaurant-automation');
    assert.ok(read('core/src/config/restaurant-automation.ts').includes('restaurant_auto_restock'));
    const api = read('core/src/services/restaurant/automation.ts');
    assert.match(api, /config\/restaurant-automation/);
});

test('餐厅场景扩展数据与全局场景登录协议字段', () => {
    const scene = read('core/src/proto/globalscenepb.proto');
    assert.match(scene, /restaurant_scene_ext_data = 12/);
    assert.match(scene, /message RestaurantSceneExtData/);
    const net = read('core/src/utils/network.ts');
    assert.match(net, /restaurant_scene_ext_data/);
    const proto = read('core/src/utils/proto.ts');
    assert.match(proto, /restaurantpb\.proto/);
    assert.ok(read('core/src/proto/restaurantpb.proto').includes('RestockDishRequest'));
});

test('HANDOFF.md 仍保留餐厅与 Token 说明', () => {
    const handoff = read('HANDOFF.md');
    assert.match(handoff, /餐厅/);
    const notes = read('RESEARCH-NOTES.md');
    assert.match(notes, /ActivityListReply/);
});

test('协议抓包检查脚本文本契约：可在未编译源码时回退 dist', () => {
    const inspector = read('core/scripts/inspect-protocol-capture.js');
    assert.match(inspector, /dist\/utils\/tsdk-runtime/);
});

test('设置页有餐厅自动化开关，餐厅页有手工操作入口', () => {
    const settings = read('web/src/components/settings/AccountFeatureSettings.vue');
    assert.match(settings, /restaurant_auto_restock/);
    assert.match(settings, /restaurant_auto_checkout/);
    assert.match(settings, /restaurant_enabled/);
    const view = read('web/src/views/Restaurant.vue');
    assert.match(view, /RestaurantOpPanel/);
    const panel = read('web/src/components/restaurant/RestaurantOpPanel.vue');
    assert.match(panel, /'restock'/);
    assert.match(panel, /'checkout'/);
    assert.match(panel, /'evictLearner'/);
    assert.match(panel, /'cleanTrash'/);
    assert.match(panel, /'moochDish'/);
    const store = read('web/src/stores/restaurant.ts');
    assert.match(store, /operate/);
    const routes = read('core/src/controllers/admin/restaurant-routes.ts');
    assert.match(routes, /\/api\/restaurant\/op\/:action/);
});
