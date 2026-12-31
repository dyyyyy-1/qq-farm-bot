export {};

/**
 * QQ 餐厅协议传输层。
 * 服务名与字段号全部来自 2026-12-28 官方客户端静态生成的 protobuf 代码，
 * 并由同日实机抓包（session-1798441169428）交叉验证：服务名、方法名、请求体字段
 * 与回包字段在抓包的 118~720 号帧中逐条对上。
 *
 * 这里只做“编码 -> 发送 -> 解码”，不做任何业务判断；业务归一化见 model.ts / index.ts。
 */

const network = require('../../utils/network');
const { types } = require('../../utils/proto');
const { runExclusiveAutomationTask } = require('../automation-lock');
const { getAmbientSendContext, runWithSendContext } = require('./context');
const { logWarn } = require('../../utils/utils');
const { error } = require('./model');

/** 官方 GlobalSceneId: 1=农场, 2=牧场, 3=餐厅 */
const RESTAURANT_SCENE_ID = 3;

const ROUTES: Record<string, [string, string, string, string?]> = {
    // 餐厅主状态
    restaurant: ['restaurantpb.RestaurantService', 'GetRestaurant', 'GetRestaurant'],
    visitorView: ['restaurantpb.RestaurantService', 'GetRestaurantVisitorView', 'GetRestaurantVisitorView'],
    // 菜谱 / 研发
    // 回包类型不是 *Reply，而是 RecipeProgressOverview（客户端生成代码 rpcCall 里的返回类型）。
    recipeProgress: ['restaurantpb.RestaurantRecipeService', 'GetAllRecipeProgress', 'GetAllRecipeProgress', 'RecipeProgressOverview'],
    restockDish: ['restaurantpb.RestaurantRecipeService', 'RestockDish', 'RestockDish'],
    replaceDish: ['restaurantpb.RestaurantRecipeService', 'ReplaceDish', 'ReplaceDish'],
    recycleDish: ['restaurantpb.RestaurantRecipeService', 'RecycleDish', 'RecycleDish'],
    researchRecipe: ['restaurantpb.RestaurantRecipeService', 'ResearchRecipe', 'ResearchRecipe'],
    revealRecipe: ['restaurantpb.RestaurantRecipeService', 'RevealRecipe', 'RevealRecipe'],
    trialRecipe: ['restaurantpb.RestaurantRecipeService', 'TrialRecipe', 'TrialRecipe'],
    speedUpResearch: ['restaurantpb.RestaurantRecipeService', 'SpeedUpRecipeResearch', 'SpeedUpRecipeResearch'],
    selectCuisine: ['restaurantpb.RestaurantRecipeService', 'SelectCuisine', 'SelectCuisine'],
    // 工作 / 员工 / 偷师
    employOverview: ['restaurantpb.RestaurantStaffService', 'GetEmployOverview', 'GetEmployOverview', 'GetEmployOverviewResponse'],
    staffCandidates: ['restaurantpb.RestaurantStaffService', 'GetStaffCandidates', 'GetStaffCandidates', 'GetStaffCandidatesResponse'],
    employmentRecords: ['restaurantpb.RestaurantStaffService', 'GetEmploymentRecords', 'GetEmploymentRecords', 'GetEmploymentRecordsResponse'],
    claimWage: ['restaurantpb.RestaurantStaffService', 'ClaimWage', 'ClaimWage', 'ClaimWageResponse'],
    claimEmploymentReward: ['restaurantpb.RestaurantStaffService', 'ClaimEmploymentReward', 'ClaimEmploymentReward', 'ClaimEmploymentRewardResponse'],
    studyDispatches: ['restaurantpb.RestaurantStudyService', 'GetStudyDispatches', 'GetStudyDispatches'],
    hostLearners: ['restaurantpb.RestaurantStudyService', 'GetHostLearners', 'GetHostLearners'],
    studyCandidates: ['restaurantpb.RestaurantStudyService', 'GetStudyCandidates', 'GetStudyCandidates'],
    dispatchStudy: ['restaurantpb.RestaurantStudyService', 'DispatchStudy', 'DispatchStudy'],
    recallStudy: ['restaurantpb.RestaurantStudyService', 'RecallStudy', 'RecallStudy'],
    payStudyTuition: ['restaurantpb.RestaurantStudyService', 'PayStudyTuition', 'PayStudyTuition'],
    previewEvictLearner: ['restaurantpb.RestaurantStudyService', 'PreviewEvictLearner', 'PreviewEvictLearner'],
    evictLearner: ['restaurantpb.RestaurantStudyService', 'EvictLearner', 'EvictLearner'],
    // 仓库 / 装修
    buildInventory: ['restaurantpb.RestaurantBuildService', 'GetBuildInventory', 'GetBuildInventory'],
    layoutSet: ['restaurantpb.RestaurantBuildService', 'GetLayoutSet', 'GetLayoutSet'],
    layout: ['restaurantpb.RestaurantBuildService', 'GetLayout', 'GetLayout'],
    furnitureLimits: ['restaurantpb.RestaurantBuildService', 'GetFurnitureLimits', 'GetFurnitureLimits'],
    decorLevelRewards: ['restaurantpb.RestaurantBuildService', 'GetDecorLevelRewards', 'GetDecorLevelRewards'],
    // 布局写操作（P0-4/P0-5）：字段号来自 game.js 生成代码 + restaurantpb.proto
    previewSaveLayout: ['restaurantpb.RestaurantBuildService', 'PreviewSaveLayout', 'PreviewSaveLayout'],
    saveLayout: ['restaurantpb.RestaurantBuildService', 'SaveLayout', 'SaveLayout'],
    switchLayout: ['restaurantpb.RestaurantBuildService', 'SwitchLayout', 'SwitchLayout'],
    buyLayout: ['restaurantpb.RestaurantBuildService', 'BuyLayout', 'BuyLayout'],
    expandLayout: ['restaurantpb.RestaurantBuildService', 'ExpandLayout', 'ExpandLayout'],
    upgradeFurniture: ['restaurantpb.RestaurantBuildService', 'UpgradeFurniture', 'UpgradeFurniture'],
    renameLayout: ['restaurantpb.RestaurantBuildService', 'RenameLayout', 'RenameLayout'],
    // 订单 / 社交
    processOrders: ['restaurantpb.RestaurantOrderService', 'ProcessOrders', 'ProcessOrders'],
    moochDish: ['restaurantpb.RestaurantSocialService', 'MoochDish', 'MoochDish'],
    cleanTrash: ['restaurantpb.RestaurantSocialService', 'CleanTrash', 'CleanTrash'],
};

async function rpc(route: string, input: any = {}, writing = false): Promise<any> {
    const [service, method, type, replyType] = ROUTES[route];
    if (!service) throw new Error(`未知餐厅调用: ${route}`);
    const requestType = types[`Rst${type}Request`];
    if (!requestType) throw error('RESTAURANT_PROTO_MISSING', `缺少餐厅协议 ${type}Request`);
    const replyMessage = types[`Rst${replyType || `${type}Reply`}`];
    if (!replyMessage) throw error('RESTAURANT_PROTO_MISSING', `缺少餐厅回包协议 ${replyType || `${type}Reply`}`);
    const body = requestType.encode(requestType.fromObject(input)).finish();
    const context = getAmbientSendContext();
    const reply = await network.sendMsgAsync(`gamepb.${service}`, method, Buffer.from(body), {
        beforeSend: () => context?.check(`gamepb.${service}`, method) || null,
        onSent: () => { if (writing) context?.onSent(`gamepb.${service}`, method); },
    });
    return replyMessage.decode(reply.body);
}

function hasRestaurantPermission(): boolean {
    return network.getUserState().unlockedSceneIds.includes(RESTAURANT_SCENE_ID);
}

/**
 * 餐厅协议的只读查询不需要切换全局场景（GetRestaurant 等直接返回结果）。
 * 这里保持与牧场一致的串行互斥，避免面板批量请求同时扎堆网关。
 */
function inRestaurant(run: () => Promise<any>): Promise<any> {
    return runExclusiveAutomationTask('restaurant.read', async () => {
        if (!hasRestaurantPermission()) throw error('RESTAURANT_LOCKED', '餐厅尚未解锁');
        return run();
    });
}

module.exports = {
    RESTAURANT_SCENE_ID,
    ROUTES,
    rpc,
    inRestaurant,
    hasRestaurantPermission,
    runWithSendContext,
    logWarn,
};
