// QQ 餐厅只读协议与 DTO 回归测试。
// 夹具来自 2026-12-28 实机抓包 session-1798441169428 中已脱敏的 GateMessage.body（base64），
// 不连接真实服务端；用于锁定 restaurantpb 的字段号、服务名与回包结构。
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

const FIXTURES = {
    // GetRestaurantReply（自己餐厅全量）
    getRestaurant: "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",
    // GetAllRecipeProgress 回包（RecipeProgressOverview map）
    recipeOverview: "CAMaFAjKg3QSDgjKg3QQAiACKAE6AEABGhYInpN0EhAInpN0EAIgAToECAYQAUABGg4ItIt0EggItIt0KAM6ABoKCPT+cxIECPT+cxoKCPL+cxIECPL+cxoWCJyTdBIQCJyTdBACIAE6BAgEEAFAARoKCOH7cxIECOH7cxoOCMyDdBIICMyDdCgDOgAaEAiZk3QSCgiZk3QQAiADOgAaCgj2/nMSBAj2/nMaCgjz/nMSBAjz/nMaFgidk3QSEAidk3QQAiABOgQIBBABQAEaFAjNg3QSDgjNg3QQAiACKAI6AEABGhIIm5N0EgwIm5N0EAIgAToAQAEaFAjJg3QSDgjJg3QQAiACKAE6AEABGgoI9f5zEgQI9f5zGhIImpN0EgwImpN0EAIgAToAQAEiBgiIJxD0Aw==",
    // ProcessOrders 请求体（已用 TSDK 解密后的明文）：orders=[{place_id:178, client_order_id:2}] timestamp
    processOrdersRequest: '0a0508b201100218e3a3cddbab34',
    // RestockDish 请求体：slot={slot_id:1, dish_id:1903003, count:40}
    restockDishRequest: '0a080801109b93741828',
    // MoochDish 请求体：host_gid=1005844081
    moochDishRequest: '08f1eccfdf03',
};

async function loadRestaurantTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
    ], { keepCase: true });
    return root;
}

test('restaurantpb 协议按官方客户端字段号加载：GetRestaurantReply / RecipeProgressOverview', async () => {
    const root = await loadRestaurantTypes();
    const GetRestaurantReply = root.lookupType('gamepb.restaurantpb.GetRestaurantReply');
    assert.ok(GetRestaurantReply.fields['restaurant']);
    assert.equal(GetRestaurantReply.fields['restaurant'].id, 1);
    const Restaurant = root.lookupType('gamepb.restaurantpb.Restaurant');
    assert.equal(Restaurant.fields['profile'].id, 1);
    assert.equal(Restaurant.fields['dish_slots'].id, 4);
    assert.equal(Restaurant.fields['open_orders'].id, 5);
    assert.equal(Restaurant.fields['social'].id, 12);
    const DishSlot = root.lookupType('gamepb.restaurantpb.DishSlot');
    assert.equal(DishSlot.fields['remaining'].id, 5);
    assert.equal(DishSlot.fields['capacity'].id, 6);
    const Overview = root.lookupType('gamepb.restaurantpb.RecipeProgressOverview');
    assert.equal(Overview.fields['recipes'].id, 3);
    assert.equal(Overview.fields['settings'].id, 4);
    const RecipeProgress = root.lookupType('gamepb.restaurantpb.RecipeProgress');
    assert.equal(RecipeProgress.fields['recipe_state'].id, 2);
    assert.equal(RecipeProgress.fields['trial_progress'].id, 7);
    const Settings = root.lookupType('gamepb.restaurantpb.RecipeSettings');
    assert.equal(Settings.fields['restock_threshold_permyriad'].id, 1);
    assert.equal(Settings.fields['low_stock_threshold_permyriad'].id, 2);
});

test('餐厅只读请求体与抓包一致：RestockDish / MoochDish / ProcessOrders', async () => {
    const root = await loadRestaurantTypes();
    const RestockDish = root.lookupType('gamepb.restaurantpb.RestockDishRequest');
    const restock = RestockDish.encode(RestockDish.fromObject({ slot: { slot_id: 1, dish_id: 1903003, count: 40 } })).finish();
    assert.equal(Buffer.from(restock).toString('hex'), FIXTURES.restockDishRequest);

    const Mooch = root.lookupType('gamepb.restaurantpb.MoochDishRequest');
    const mooch = Mooch.encode(Mooch.fromObject({ host_gid: 1005844081 })).finish();
    assert.equal(Buffer.from(mooch).toString('hex'), FIXTURES.moochDishRequest);

    const Process = root.lookupType('gamepb.restaurantpb.ProcessOrdersRequest');
    const orderReq = Process.fromObject({ orders: [{ place_id: 178, client_order_id: 2 }], timestamp: '1798441226723' });
    const hex = Buffer.from(Process.encode(orderReq).finish()).toString('hex');
    assert.equal(hex, FIXTURES.processOrdersRequest);
});

test('餐厅回包解码：GetRestaurantReply 的菜品槽、订单与社交字段来自真实抓包', async () => {
    const root = await loadRestaurantTypes();
    const Reply = root.lookupType('gamepb.restaurantpb.GetRestaurantReply');
    // 只截取了抓包帧的前段（profile/staffs 部分）；验证可解析核心结构
    const message = Reply.decode(Buffer.from(FIXTURES.getRestaurant, 'base64'));
    const restaurant = Reply.toObject(message, { longs: String, defaults: false }).restaurant;
    assert.equal(restaurant.profile.name, '冚家铲');
    assert.equal(Number(restaurant.profile.level), 12);
    assert.ok(restaurant.staffs && restaurant.staffs.length >= 2);
    assert.equal(Number(restaurant.staffs[0].staff_id), 1);
    // 菜品槽：主菜第 1 槽 1903005，剩余 1299/1300
    const main = restaurant.dish_slots.main_slot;
    assert.equal(Number(main[0].slot_id), 1);
    assert.equal(Number(main[0].dish_id), 1903005);
    assert.equal(Number(main[0].remaining), 1299);
    assert.equal(Number(main[0].capacity), 1300);
    // 社交：有一条 social_items（他人放的菜）
    assert.ok(restaurant.social.social_items && restaurant.social.social_items.length >= 1);
});

test('菜谱研发进度：RecipeProgressOverview map 解码结果与抓包一致', async () => {
    const root = await loadRestaurantTypes();
    const Overview = root.lookupType('gamepb.restaurantpb.RecipeProgressOverview');
    const message = Overview.decode(Buffer.from(FIXTURES.recipeOverview, 'base64'));
    assert.equal(Number(message.cuisine_id), 3);
    // protobufjs 默认把 map<int64,...> 的 key 当 Long 对象存；按 dish_id 字段定位已掌握菜品。
    const recipes = Object.values(message.recipes || {});
    assert.ok(recipes.length > 0);
    const mastered = recipes.find((r) => Number(r.dish_id) === 1901001);
    assert.ok(mastered);
    assert.equal(Number(mastered.recipe_state), 2);
    assert.equal(Number(message.settings.restock_threshold_permyriad), 5000);
    assert.equal(Number(message.settings.low_stock_threshold_permyriad), 500);
});
