# 交接说明（HANDOFF）

> 新会话 / 新工作区从这份文档开始，配合 `RESEARCH-NOTES.md` 使用。
> 时间：2026-12-29（第四版：餐厅代号 → 名称/属性/图片）
>
> 第四版增量（2026-12-29，离线可复现）：
> - 新增 `core/scripts/extract-restaurant-config.js`：从 QQ 缓存/官方 CDN 解出 rstRes 的 RSTRestaurantDish /
>   RSTRestaurantIngredient / RSTRestaurantFurniture / RSTRestaurantFurnitureSkin / RSTRestaurantCuisine / RSTItemInfo
>   （文本为 base64 + XOR，key 取 game.js InitGlobal.decryptKey=`NQF_SHANGXIANDAMAI_#2026_SECURE`），并下载图片。
>   产物：`core/src/gameConfig/restaurant/RestaurantConfig.json`（450 菜品 / 78 食材 / 72 家具 / 146 皮肤 / 218 物品名）、
>   `core/src/gameConfig/restaurant/restaurant-assets.json`（890 张图，含来源 URL 与 sha256）、
>   `web/public/restaurant/assets/*.png`（约 15.9MB，文件名即契约）。
> - 新增 `core/src/services/restaurant/describe.ts`（dish/ingredient/furniture/furnitureSkin/item 查名与图）与
>   `core/src/config/restaurant-config.ts`（配置表索引，含 getDishById/getDishName/getCuisineName 等）。
> - `model.ts` 的 dishSlotDto / orderDto / furnitureDto / itemDto 增加 dishName/dishImage、mainDishName/sideDishName、
>   name/image、skin.name/skin.image；`index.ts` 的菜谱（name/image/cuisineName）、工作（偷师/家中客人 dishName）、
>   仓库（家具/家具商品/skinGoods 的 name/image）、`actions.ts` 的补货预览/结账回执都带上了名称与图片。
> - 前端：菜谱/工作/仓库/装修/操作面板改用名称+缩略图（`/restaurant/assets/*.png`）；界面不再出现“菜品 1903005”这类裸代号。
> - 测试：新增 `core/tests/restaurant-config.test.js`（6 用例：配置表、素材 sha256、describe、DTO、回退、静态引用），
>   餐厅相关共 34 用例全过；`tsc --noEmit`、`vue-tsc`、`pnpm build` 均通过；`current-change-coverage` 通过。
> - 未做/已知：食材 40002（白萝卜）与 1999036 的图标 URL 在配置里解析不到（`failed:2`），仅保留名称；其余图片全部下载成功。
> - 2026-12-29 第二轮已 push 到 `origin/main`（1bbe623 为餐厅写操作版本；本轮名图改动尚未 commit）。
>
> 第三版说明（2026-12-28 16:40 之后，全部离线可验证）：
>
> 第三版增量（2026-12-28 16:40 之后，全部离线可验证）：
> - 后端写操作 `core/src/services/restaurant/actions.ts`：`restock`（RestockDish，只补已解锁/有菜/未满槽位，缺省补到容量；显式 count 超剩余容量直接拒绝）、
>   `checkout`（只对 checkoutAtMs <= now 的到期订单逐单发 ProcessOrders，带毫秒时间戳）、
>   `evictLearner`（先 PreviewEvictLearner 拿 preview_token 再 EvictLearner）、
>   `cleanTrash`（先看好友餐厅 social.trashes，空则拒绝）、`moochDish`（can_mooch=false 拒绝）、
>   统一入口 `operateRestaurantAction(action, input)` 与 `previewRestock`。
> - 自动化：`core/src/services/restaurant/automation.ts` + `core/src/config/restaurant-automation.ts`
>   （`restaurant_enabled` 总开关、`restaurant_auto_restock`、`restaurant_auto_checkout`、`restaurant_check_minutes` 默认 10、最小 5，
>   全部默认关闭）；worker 统一调度接入 `runRestaurantRoutine`（与牧场同构，等待首轮农场/好友巡查、网关空闲、失败退避）。
> - API：`POST /api/restaurant/op/:action`（restock/checkout/evictLearner/cleanTrash/moochDish）、`POST /api/restaurant/restock/quote`；
>   worker-api 新增 `previewRestaurantRestock` / `operateRestaurant`；data-provider 同名方法。
> - 前端：`web/src/components/restaurant/RestaurantOpPanel.vue`（餐厅页新增「操作」页签：逐槽补货/全部补满、处理到期订单、驱逐偷师客人、好友 GID 打扫/偷吃）；
>   `web/src/stores/restaurant.ts` 增加 `operate()` 与 `ops` 页签；设置 →「日常与活动」新增「餐厅」卡片（总开关 + 自动补货 + 自动结账 + 巡查间隔）。
> - 测试：`restaurant-actions.test.js`（10）、`restaurant-automation-wiring.test.js`（7+）、`admin-token.test.js`（2）、原有 `restaurant-protocol.test.js`（4），全过；
>   `current-change-coverage.test.js` 通过（改动文件都有测试/静态契约引用）。全量测试里仍有若干既有失败与本次无关：
>   缺 `tools/analyze-keepalive-capture`、缺 `docs/giftcode-20261201.md`、缺 `.github/workflows/upstream-sync.yml` 等
>   （仓库本身是合入上游后的裁剪版）。
> - 抓包：`core/scripts/inspect-protocol-capture.js` 修复了无法 require `tsdk-runtime` 的问题（回退 dist）、并为未声明 service 的 restaurantpb 做按消息名兜底；
>   重跑 `node scripts/inspect-protocol-capture.js <抓包目录> --service RestaurantRecipeService` 可解出抓包请求/回包。
> - 未做：`ResearchRecipe`/`RevealRecipe`/`TrialRecipe`/`SpeedUpRecipeResearch`/`SelectCuisine`/`DispatchStudy`/`RecallStudy`/`PayStudyTuition`/`ClaimWage`/`ClaimEmploymentReward`/`ReplaceDish`/`RecycleDish`/`HireStaff` 等仍需按需再开；
>   好友餐厅（visitor）在账号连接后人工点验；自动补货未在真实账号上跑过（需先同步 Code）。
> - 服务仍需重新同步 Code 才能连上；本轮没有启动/操作真实账号。

## 〇、本轮已完成（代码已改，未 commit）

仓库在 `D:\qqfarm-bot`，`main`，基线提交 `ffdf421`。改动全部在工作区（未提交）。
本轮新增/修改（`git --no-pager status --short` 可看全量）：

### 1. QQ 餐厅只读（第一批，全部只读，无写操作）

协议来源：最新官方客户端 `game.js` 静态生成的 `restaurantpb` 模块 + 实机抓包
`D:\QQfarm-code\release\protocol-captures\session-1798441169428`（操作：补货、换菜、
驱逐、偷吃、打扫、丢垃圾；抓包是开启 `QQfarm-code` 的「协议模式」，并在 QQ 里重新打开农场产生新连接后拿到的完整网关帧）。

新增文件：

- `core/src/proto/restaurantpb.proto`：从客户端静态生成代码自动提取的 214 个消息，
  已对齐字段号；含 `GetRestaurantReply`、`RecipeProgressOverview`（`recipes` 是 map<dish_id, RecipeProgress>）、
  `GetBuildInventoryReply`（含 map 统计、`skin_ids`）、`RestockDishRequest`、`ReplaceDishRequest`、
  `RecycleDishRequest`、`ProcessOrdersRequest`、`MoochDishRequest`、`CleanTrashRequest`、
  `PreviewEvictLearnerRequest`/`EvictLearnerRequest` 等。
  注意：客户端 RPC 的返回类型不是都叫 `*Reply`——`GetAllRecipeProgress` 返回 `RecipeProgressOverview`，
  `GetEmployOverview`/`GetStaffCandidates`/`GetEmploymentRecords` 返回 `*Response`。
- `core/src/services/restaurant/{transport,model,index,context}.ts`：
  - `transport.ts`：RPC 路由表（服务名+方法名+消息名）、`inRestaurant()` 串行互斥、`hasRestaurantPermission()`
  - `index.ts`：6 个只读入口 —— `getRestaurantState` / `getRestaurantVisitorView` /
    `getRecipeProgress` / `getWorkOverview` / `getWarehouseOverview` / `getLayoutDetail`
  - 已处理的坑：map<int64,T> 的 key 在 protobufjs 是二进制字符串，菜品 id 以 value.dish_id 为准；
    `GetLayoutSet` 实测持续返回 1020002 网络繁忙（客户端本次也没调用它），仓库页对它做了失败降级。
- `core/src/controllers/admin/restaurant-routes.ts`：`GET /api/restaurant`、`/api/restaurant/visitor?hostGid=`、
  `/api/restaurant/recipes`、`/api/restaurant/work`、`/api/restaurant/warehouse`、`/api/restaurant/layout?layoutId=`。
- `core/tests/restaurant-protocol.test.js`：4 个离线测试（字段号、抓包请求体 hex 一致、真实回包解码、菜谱 map），全过。
- 前端：`web/src/stores/restaurant.ts`、`web/src/views/Restaurant.vue`、
  `web/src/components/restaurant/{RestaurantRecipePanel,RestaurantWorkPanel,RestaurantWarehousePanel,RestaurantDecorPanel}.vue`；
  场景切换 `web/src/components/SidebarSceneSwitch.vue` 增加「餐厅」，
  `web/src/stores/scene.ts` 增加 `restaurant` 场景与 `SCENE_BRAND.restaurant`，
  `web/src/router/menu.ts` 增加 `/restaurant`（scenes: ['restaurant']），`Sidebar.vue` 品牌名按场景切换。

修改的已有文件：

- `core/src/utils/proto.ts`：加载 `restaurantpb.proto` + 注册 114 个 `Rst*` 类型；
  注册 `RestaurantSceneExtData`。
- `core/src/proto/globalscenepb.proto`：`PlayerSceneLoginReply` 增加 `restaurant_scene_ext_data = 12`，
  新增 `RestaurantSceneExtData`。
- `core/src/utils/network.ts`：`loginGameScene` 支持 `globalSceneId=3`（餐厅）取 `restaurant_scene_ext_data`。
- `core/src/core/worker-api.ts`：6 个餐厅只读方法加入 `READ_ONLY_PANEL_METHODS` + switch。
- `core/src/runtime/data-provider.ts`：对应 provider 方法。
- `core/src/controllers/admin/index.ts`：挂载 `mountRestaurantRoutes`。

### 2. 后台登录 Token 持久化 + 面板显示

- 新增 `core/src/models/admin-token.ts`：Token 落盘 `core/data/admin-token.json`（`ensureToken/rotateToken/getTokenInfo`）。
- `core/src/controllers/admin/context.ts`：启动时加载持久化 Token 进 `ctx.tokens`。
- `core/src/controllers/admin/auth-routes.ts`：`/api/login` 返回持久化 Token（不再每次新生成）；
  改密码时 `rotateToken()` 换发；`/api/logout` 不再吊销共享 Token（只断 socket）；
  新增 `GET /api/user/token` 返回 `{token, createdAt, updatedAt}`。
- 前端 `web/src/components/Sidebar.vue`：侧栏底部新增 Token 行（前 8 位…后 6 位显示 + 复制按钮，点复制即可贴到助手）。
- 当前持久化 Token（已写入 `core/data/admin-token.json`）：`2970a2ccd8b66dd57a3a2bc132a52445329f0dc41bc1931b`。
  已在 `D:\QQfarm-code\release` 的助手设置里填好（Token 存 Windows 凭据管理器，key `qq-farm-bot-server-token`）。

## 一、本轮已实机验证的接口（2026-12-28 16:13 前后，账号连接时）

真实账号 `979654289`（账号 id=1）上调用：

| 接口 | 结果 |
|---|---|
| `GET /api/restaurant` | ✅ 200，餐厅「冚家铲」Lv12，主菜槽 1903005/1903006，配菜槽 1900406，6 个 openOrders，social 等 |
| `GET /api/restaurant/recipes` | ✅ 200，cuisine_id=3，17 个菜谱（state 0/2/3/4），阈值 5000/500 permyriad |
| `GET /api/restaurant/work` | ✅ 200，4 个员工、偷师派遣、家中客人、雇佣记录 |
| `GET /api/restaurant/warehouse` | ✅ 200（`GetLayoutSet` 1020002 繁忙已降级），48 个家具商品、owned/limit 统计、14 个 skin_ids |
| `GET /api/restaurant/layout` | ✅ 200，布局 1 的 52 件家具 |

**未验证**：前端「餐厅」页在浏览器里的显示（本轮未做人工视觉验收）；`/api/restaurant/visitor`（好友餐厅）本轮未实测。

## 二、下一轮先做的事

1. **立刻跑起来看前端餐厅页**：打开 `http://localhost:3007`，侧栏切「餐厅」，四分区（菜谱/工作/仓库/装修）应能显示。
2. **Token 验证**：侧栏底部 Token 行应显示且「复制」可用；重启服务后 Token 不变（已验证：重启前后 `/api/login` 返回同一 token）。
3. **账号 Code 问题**：`QQfarm-code` 抓的 Code 是一次性的——`/api/accounts/1/start` 用过后再重启服务重连会 400。
   服务重启后**不能**直接靠旧 Code 重连；需要重新同步一次 Code（或改进：服务端重启不重启 worker / 在启动时检测 400 后引导重新同步）。
4. 服务端当前在跑（PID 9912，端口 3007，后台任务 `pwsh-7f2d9559a3604402`）。账号当前未连接（Code 已一次性消费），需要用助手重新同步。启动命令：`cd D:\qqfarm-bot; node core/client.js`（后台跑）。
5. 待做需求（用户说先不做，下次再做）：
   - 自动补货（`RestockDish` 单槽/一键 all；阈值来自 `settings.restock_threshold_permyriad`，用户要确认规则）
   - 做任务（`TaskService.TaskInfo` 的 task_type 7/8/9 是餐厅任务；抓包里有 task_type 7/8/9 的餐厅任务，需确认「做任务」语义）
   - 分享：用户提到「如有分享需要分享，原仓库应该有类似参考」——原仓库有分享奖励/分享上报（ShareService.ReportShare）模式可参考，餐厅任务里也可能有 do_shared 字段（ClaimTaskRewardRequest.do_shared）
   - 研发菜品（`ResearchRecipe`/`RevealRecipe`/`TrialRecipe`/`SpeedUpRecipeResearch`，当前账号等级不足未验证）
   - 更换上架菜品（`ReplaceDish` 是「新研发后直接替换」接口，`RecycleDish` 下架）
   - 其他：`ProcessOrders`（结账）、`ClaimWage`（领工资）、`MoochDish`（偷吃）、`CleanTrash`（打扫）、`EvictLearner`（驱逐）

## 三、继续开工的操作要点

- **服务**：`cd D:\qqfarm-bot; node core/client.js`（后台）。当前有 2 个历史后台任务（已死）：
  `pwsh-7f2d9559a3604402` 是最新的（应在跑，确认端口 3007）。
- **助手** `D:\QQfarm-code\release\QQFarmCodeHelper-v0.3.3-portable.exe`（已在跑，PID 29536）：
  - 系统代理被 v2rayN `127.0.0.1:10808` 占着，导致助手「启动代理」禁用；要用助手需先关 v2rayN 系统代理。
  - 「协议模式」在开发者设置里（助手里连续点版本号 5 次），开启后线程监听并抓包到
    `D:\QQfarm-code\release\protocol-captures\session-<ts>\{session.json,manifest.jsonl,connections.jsonl,handshakes/,NNNNNN-send.bin,NNNNNN-recv.bin}`。
    协议模式下账号行「同步」按钮禁用（需先关协议模式再同步 Code）。
  - 同步流程：点助手账号行「重新同步」→ 可能弹 Windows 临时证书警告，点「是」→ 在 QQ 里重新打开
    「QQ经典农场」→ 助手显示「已同步」。同步完成后服务端 `accounts.json` 的 code 更新。
  - 助手 UI 自动化（UIA）：`Add-Type -AssemblyName UIAutomationClient` 后找窗口名「QQ农场 Code 获取助手」，
    Edit 名「后台登录 Token」、Button「保存设置」「重新同步」「协议模式」「获取后自动同步」。窗口最小化时
    bounding rect 在 -32000，先 `WindowPattern.SetWindowVisualState(Normal)`；Button 的 InvokePattern 有时不可用，用鼠标 `mouse_event` 点击 bounding rect 中心。
- **抓包解码**：请求体是 TSDK 加密的，用 `core/dist/utils/tsdk-runtime` 的
  `new TsdkRuntime({...}).init()` 然后 `runtime.transform(buf, true)` 解密；回包明文可直接
  `GateMessage.decode`（`gatepb.Message`）。`core/scripts/inspect-protocol-capture.js` 的 `--decrypt-requests`
  当前不能直接 require（`../src/utils/tsdk-runtime` 是 ts，需 dist 或编译后再跑）。
- **管理员登录**：`POST /api/login {username:'admin',password:'admin'}` 返回 `data.token`（也是上面那个持久化 token）。
  接口 header 用 `x-admin-token` 和 `x-account-id`（不是 Bearer）。
- **给 QQ 农场发协议前**确认账号已运行（`/api/accounts/1/start`，或助手同步会调）。

## 四、既有研究/验证方法（沿用）

1. **找最新源码目录**（按 `tsdk/tsdk.wasm` 时间选最新且完整）。
2. **从 `game.js` 读 protobuf 定义**：`System.register` 模块 + 静态 encode/decode；
   餐厅模块是 `System.register("chunks:///_virtual/restaurantpb.ts", ...)`，位置 `in游戏js` 的
   `l.<Name>=function(){function e(` 形式，decode switch 的 `case N:` 给字段号，
   `e.prototype.<field>` 给字段名，encode 的 `t.uint32(...).<type>(e.<field>)` 给类型。
3. **官方目录只读**：`miniapp_src` / `gamecaches` 不要原地修改。

## 五、待办（原活动协议缺口，仍未动）

1. 重建 `activitypb.proto` 的 `ActivityListReply`（`groups` + `all_activities`/`ActivitySummary`）与 `ActivityGroup`/`ActivityHead`
2. 按客户端重写 `ActivityData` 字段表，处理 117/118/130 冲突，补齐缺失字段
3. 更新 `activity-windows.ts` / `activity-center.ts` / `charity.ts` / `travel.ts`
4. 跑类型检查 + 现有测试（`core` 目录）
5. 用真实（脱敏）回包验证 `groups` / `all_activities` 结构
6. 提取 `Operate` 各 cmd 的请求字段（客户端 switch 分支）
7. 确认 `decryptKey` 用途；看 `subContext.js` 是否有额外业务逻辑

## 六、本轮边界与注意事项

- 真实账号操作注意：助手同步/启动会更新服务端 Code；重启用旧 Code 会 400（一次性）。
- 修改的代码还没 commit；`HANDOFF.md`、`RESEARCH-NOTES.md` 仍未跟踪。
- 构建命令：`pnpm -C core exec tsc --noEmit`、`pnpm -C web run typecheck`、`pnpm build`（根目录，build web+core）。
- 测试：`cd core && node --test tests/restaurant-protocol.test.js`（4 pass）。全量测试本轮没跑。
- `core/data/admin-token.json` 已生成（持久 token），勿把真实 token 提交进 git（`core/data/` 在 gitignore 里）。
