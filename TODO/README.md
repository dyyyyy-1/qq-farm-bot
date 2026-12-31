# QQ 餐厅工程 TODO

> 版本：v1（2026-12-31）
> 基线提交：`9e8125b5`（已合并上游 muyuewang/qq-farm-bot-404 @3697b9ac；餐厅整体采用上游实现，本地自研餐厅已删除）
> 配套文档：[HANDOFF.md](<./HANDOFF.md>)、[RESEARCH-NOTES.md](<./RESEARCH-NOTES.md>)
>
> 说明：本文档是**餐厅功能的唯一优先级清单**。已完成能力列在“现状”，未完成项按 P0→P3 排。
> 每次开始/结束一个任务时，更新对应条目的状态列，并在文末“变更记录”加一行。

---

## 一、现状：已具备的能力

| 能力 | 位置 / 说明 | 状态 |
|---|---|---|
| 只读巡查 | `services/restaurant/index.ts`：`getRestaurantState` / `getRestaurantVisitorView` / `getRecipeProgress` / `getWorkOverview` / `getWarehouseOverview` / `getLayoutDetail` | ✅ |
| 手工操作 | `actions.ts`：补货、到期订单结账、驱逐偷师、打扫、偷吃；`POST /api/restaurant/op/:action` | ✅ |
| 自动补货 / 自动结账 | `services/restaurant/automation.ts` + `config/restaurant-automation.ts`，默认关 | ✅ |
| 名称与官方图片 | `RestaurantConfig.json`（450 菜 / 78 食材 / 146 皮肤 / 218 物品名）+ `web/public/restaurant/assets/` 890 张 | ✅ |
| 前端 | `views/Restaurant.vue`：菜谱 / 工作 / 仓库 / 装修 / 操作 5 个页签 | ✅ |
| 协议 | `proto/restaurantpb.proto`（214 消息）+ 抓包 `session-1798441169428` | ✅ |
| 配置提取 | `scripts/extract-restaurant-config.js`（base64+XOR，KEY=`NQF_SHANGXIANDAMAI_#2026_SECURE`） | ✅ |

已知缺口：食材 `40002`/`1999036` 解析不到图片 URL；`GetLayoutSet` 实测持续 `1020002` 网络繁忙（仓库页已降级）；
真实账号的 Code 一次性，重启服务后需重新同步，未经真机验证的接口都标注在下方。

协议字段/服务名必须来自官方 `game.js` 生成代码或实机抓包，**不要按字段名猜**。
`restaurantpb.proto` 里的 service 名不在 proto 中声明，但抓包里的 `gamepb.restaurantpb.<Service>` 名是可信的
（见 `transport.ts` 的 `ROUTES` 表）。`TaskService` / `ShareService` 目前里仓已有农场实现（`services/task.ts` /
`services/share.ts`），`TaskInfoRequest.global_scene_id` 与 `ShopProfilesRequest.global_scene_id` 字段已预留
（1=农场、2=牧场、3=餐厅），餐厅任务/商城是否复用同一 service 用 `global_scene_id=3` 区分，**需抓包确认**。

---

## 二、优先级总览

| 优先级 | 主题 | 为什么 | 预计 |
|---|---|---|---|
| **P0** | 装修（含 2.5D 视图 + 装修度性价比计算） | 用户明确最高；现有 `GetLayout` 已有坐标/方向/遮挡数据，仅差摆放写操作与编辑器 | 大 |
| **P1** | 任务（含“29 级主菜”自动完成 + 分享加倍） | 解锁菜谱的门槛；协议 `taskpb` 已有 `share_multiple` / `do_shared` 机制，风险低 | 中 |
| **P1** | 分享（同农场） | 任务/活动依赖；可直接复用 `services/share.ts` 的 `CheckCanShare → ReportShare → ClaimShareReward` | 小 |
| **P2** | 商城（同农场） | 现有家具商品/皮肤商品只读；购买是买装修度与菜谱的入口，但需要先把更稳的共享能力做好 | 中 |
| **P2** | 仓库升级 | 现在只读；购入/升星/皮肤切换/布局套装是装修的前置 | 中 |
| **P3** | 工作自动流转 | 现有只读员工/偷师；`ClaimWage`/`ClaimEmploymentReward`/`HireStaff`/`ChangeStaffJob`/`DispatchStudy` 等已入 ROUTES 未开放 | 中 |
| **P3** | 菜谱研发/试验/解锁 | 研发消耗资源并占时间，需先有“研发性价比”再自动化 | 中 |
| **延后** | 开业大吉、爆单计划（活动） | 用户明确暂缓；按 `AGENTS.md` 活动窗口规则接入，不放在本轮 | — |

---

## 三、P0：装修（最高优先级）

### 3.1 目标
1. 餐厅“装修”页从**只读布局**升级为**可查看的平面/2.5D 视图**：展示地板、墙、桌椅、灶台、出餐台、摆件等物件位置/方向/层级。
2. 提供**装修度计算**：给定当前布局/背包家具/在售家具，算出“到下一档 `decor_level` 的最省资源摆法”。
3. 提供**摆放编辑**能力（拖拽或坐标输入），走现有前置校验，保存成功后刷新服务端 `DecorScore`。

### 3.2 现有数据与协议（已确认）
- 读：`GetLayout` → `Layout{layout_id,name,active,has_saved_layout,last_save_at,version,furnitures[],covers[]}`；
  每个 `Furniture{instance_id,item_id,level,placement{zone_id,position_x,position_y,direction},skin{skin_id},buffs}`。
- 读：`GetBuildInventory` → `furnitures[]`（实例）+ `furniture_goods[]` + `skin_goods[]` + `limit_by_furniture_type` 等。
- 读：`GetDecorLevelRewards` → `DecorLevelReward{level,required_score,buffs}`（`decor_level` 门槛表）。
- 读：`Restaurant.score` → `DecorScore{total_score,furniture_score,expansion_score,skin_score,decor_level,next_decor_level_score,buffs}`。
- 写：`PreviewSaveLayout{layout_id,change:{added[],updated[],covers[]}}` → `LayoutScorePreview{before_total,after_total,before_build_level,after_build_level}`；
  `SaveLayout{layout_id,change,name}`；`SwitchLayout{layout_id}`；`BuyLayout{layout_id}`；`ExpandLayout{x_cells,y_cells}`；
  `UpgradeFurniture{instance_id}`；`RenameLayout`；`SetRestaurantCharacter`；`RenameRestaurant`。
- 布局物品表：`RSTRestaurantFurniture`（72 条：`furniture_type` 桌椅/灶台/出餐台/地板/墙纸/门/学艺台/地毯/摆件/墙饰/招牌，
  `score`、`grid_size{width,height}`、`default_direction`、`stateMap`、`place_layer`、`points`、`default_skins`）；
  `RSTRestaurantFurnitureSkin`（146 条，`furniture_id`）；`RSTItemInfo`（218 个 205/207 家具物品名 + 图标）。
- 前端已有：`components/restaurant/RestaurantDecorPanel.vue`（目前是网格列表）。

### 3.3 子任务（按顺序）
- [x] **P0-1 装修数据归一化（后端）** ✅ 2026-12-31：地图/区域/家具网格配置（extract 脚本已补 RSTRestaurantMap/Zone/Level/LayoutScheme/Overlap/FurnitureLevelNeed/FurnitureLevel），furniture DTO 带 type/grid/layer/directionMask，layout 响应带 map+zones，warehouse 商品带网格信息
  - `layout` DTO 增补 `zone`/`grid` 推断字段（`zone_id` 到坐标系的映射需从 `RSTRestaurantMap`/`MapConfig` 配置或客户端
    Prefab 中确认；**未确认前不要写死 2.5D 投影公式**）。
  - 把 `grid_size`、`place_layer`、`default_direction/stateMap` 从 `RestaurantConfig.json` 暴露到
    `getLayoutDetail` / `getWarehouseOverview` 的响应（`furnitures[]` 每项带 `type/name/image/width/height/layer`）。
  - 测试：用 `session-1798441169428` 的 `GetLayout`/`GetBuildInventory` 脱敏回包做 fixture。
- [x] **P0-2 装修度计算引擎（后端，纯函数，可单测）** ✅ 2026-12-31：`decor-plan.ts` + `GET /api/restaurant/decor-plan`；口径已验证（已摆放家具 score 之和 = furniture_score = 542）；皮肤分/扩容费用未确认→不排序并标注；余额制贪心推荐，补不齐给出缺口与 blockedReason
  - 输入：`DecorScore`、`DecorLevelReward`、已拥有家具实例、在售家具商品与价格、
    `skin_goods`、扩容价格（如 `ExpandLayout` 有价格字段需确认）、可用货币余额。
  - 输出：`{ nextLevel, currentScore, nextScore, gap, options: [{action: 'upgrade'|'buy'|'skin'|'expand',
    furnitureId, itemId, cost, scoreGain, costPerScore, currency, limit, unlocked}], recommended, totalCost }`。
  - 排序：`costPerScore` 升序，同分按 `scoreGain` 降序；只算**已解锁/限购未满/余额够**的项；需要计入
    `furniture_score`/`skin_score`/`expansion_score` 各自上限（若协议没有上限字段则标注“未确认”）。
  - 单元测试：构造夹具验证 `gap=0`、跨多档、限购、余额不足、买不齐时“最少缺口”的贪心结果；
    不能把“算不出来”输出成 0。
- [x] **P0-3 布局图渲染（前端）** ✅ 2026-12-31：`RestaurantDecorMap.vue`（等距投影 SVG、区域多边形+区域名、按层/深度排序家具、未摆放区）；**投影偏移为按配置推算、未与官方渲染逐像素核对**，待在真机确认。
  2026-12-31 追加：**只显示室内**——`mapZones()` 给区域加 `indoor` 标记（101/102/103/105/106/107 室内，104 街区室外），
  `getLayoutDetail` 返回 `indoorBounds`（室内并集 22×22，x/y 2..24），前端只画 `indoor` 区域、网格与室内家具，
  街区家具单独计数为「不显示」；顶部提示改「室内等距视图」。
  - 2.5D 用 isometric 投影：`screenX = (x - y) * tileW/2`、`screenY = (x + y) * tileH/2`；但**瓦片尺寸/原点/朝向
    (`direction_mask` 4 bit) 从官方 Prefab 或抓包 `Placement` 反推后再定**。
  - 支持点击/悬停高亮物件、按 `place_layer` 叠放、显示 `place_layer` 与遮挡；无 `placement` 的物件放“未摆放”区。
  - 视觉复用 `web/public/restaurant/assets/item_*.png` 与 `furniture_*.png`。
- [x] **P0-4 布局编辑与保存（后端 + 前端）** ✅ 2026-12-31：后端 `actions.moveFurniture`（读当前布局→整数/室内边界/区域/朝向校验→PreviewSaveLayout 看 before/after 总分（降分拒绝 `RESTAURANT_SCORE_DOWN`）→SaveLayout）+ `switchLayout`/`renameLayout`；transport 路由 + proto 类型注册；前端装修面板加「编辑家具」区（点选家具→改 X/Y/区域/朝向→保存移动），DecorMap 支持点选与选中高亮。**注：抓包里没有 SaveLayout/PreviewSaveLayout 帧，字段号来自 proto；真机保存需用户验证。**
  - 先做「移动/旋转/移除」单物件编辑：`PreviewSaveLayout` 得到 `before/after_total` 比当前高才允许
    `SaveLayout`（服务端校验是最终防线）；每次保存后重新读 `GetLayout` + `GetBuildInventory` 刷新。
  - 编辑器前端先做坐标/方向下拉（不依赖拖拽）；拖拽（`pointermove` 吸附格点）第二阶段再做。
  - 遵守约定：手工入口与自动化共用同一后端动作，不允许前端绕过。
- [x] **P0-5 扩容与升级** ✅ 2026-12-31：`actions.expandLayout`（ExpandLayout{x_cells,y_cells}，校验非零且 ≤50 格）、`actions.upgradeFurniture`（校验实例存在，带下一级 levelNeed 提示）；`operateRestaurantAction` 已含 moveFurniture/expandLayout/upgradeFurniture；前端编辑区有「升级 Lv.N+1」与「扩容 +1 格（垂直）」按钮。**扩容价格字段协议没有，未做费用预估。**
  - `ExpandLayout{x_cells,y_cells}`、`UpgradeFurniture{instance_id}` 接入 `POST /api/restaurant/op/*`；
    升级前做 `Preview`（若协议无 preivew，先在本地算素材与数量，再让服务端拒绝兜底）。
- [x] **P0-6 自动化（可选，默认关）** ✅ 2026-12-31：`restaurant_auto_layout` 开关（默认关）；`automation.autoLayout` 保守策略：已拥有未摆放且 score>0 的家具按贪心放室内空位（每轮最多 3 件，只走 added 不改已有布局，降分取消）；设置页餐厅卡片加「自动布置」开关。
  - 目标：自动布置 furniture 中“未摆放且加分会最大化”的物件，不动已有家具布局。
  - 先提供配置开关 `restaurant_auto_layout`；不默认开启；只做“把背包未摆放物件放到空位”的保守策略。
- [ ] **P0-7 验收**（离线部分已做：单测/类型/构建；真机布局保存、扩容、升级、自动布置需用户人工验收）
  - 单测：装修度计算、`PreviewSaveLayout`/`SaveLayout` 请求体与抓包一致、`ExpandLayout`/`UpgradeFurniture` 的校验；
  - 前端类型检查 + 构建；页面在**无 layout、有 layout、满格、长名称**下渲染不破；
  - 真机由用户人工验收（Code 需重新同步）。

**依赖/风险**：坐标系与 2.5D 参数必须来自官方数据；`GetLayoutSet` 实测 `1020002` 网络繁忙，需重试降级；
`LayoutChange` 的覆盖物字段（`covers`）含义未确认。

---

## 四、P1：任务（含“29 级主菜”自动完成 + 分享加倍）

### 4.1 目标
- 餐厅任务（含“掌握 29 级主菜”这类成长任务）在服务端可读；
- 自动识别“可完成/可领取”的任务并自动执行完成条件；
- 带 `share_multiple > 1` 的任务在领取时走分享翻倍（`ClaimTaskReward{id, do_shared=true}`），等价于农场分享流程。

### 4.2 现状与协议（已确认/待确认）
- 农场侧已有 `core/src/services/task.ts`（`TaskInfo` / `ClaimTaskReward` / `ClaimDailyReward` / `ClientReportProgress`）
  与 `core/src/services/share.ts`（`CheckCanShare` / `ReportShare` / `ClaimShareReward`）。
- `taskpb.proto`：`TaskInfoRequest{global_scene_id=1}`、`Task{id,progress,is_claimed,is_unlocked,rewards,total_progress,
  share_multiple,params,desc,task_type,group,cond_type,...}`、`ClaimTaskRewardRequest{id, do_shared}`、
  `BatchClaimTaskRewardRequest{ids[], do_shared}`、`ClaimDailyRewardRequest{type, point_ids[]}`。
- **待确认**：餐厅任务是否在 `TaskService.TaskInfo` 里用 `global_scene_id=3` 返回，还是 `restaurantpb` 另有 TaskService
  （当前 `restaurantpb.proto` 无任务消息，抓包里也没有 restaurant 任务帧）。需重新抓一次餐厅任务面板确认；
  若复用 `TaskService`，`global_scene_id` 必须用 `3` 而不是农场默认。
- “29 级主菜”疑似成长任务（`task_type` / `group` / `params` 里带菜品 id 或等级），要用真实回包确认 task id，
  **不要写死任务 id**；应按 `desc` / `params` / `cond_type` 语义匹配。

### 4.3 子任务
- [ ] **P1T-1 协议确认**：抓一次餐厅任务面板（含 `TaskInfo` 请求与返回），保存脱敏 fixture；
  确认 `global_scene_id=3` 是否区分；确认 `share_multiple` 单位与 `do_shared` 的语义。
- [ ] **P1T-2 任务读取**：`getRestaurantTasks()` → 归一化 `{id,desc,progress,totalProgress,canClaim,shareMultiple,rewards,type,group,params}`；
  接 `GET /api/restaurant/tasks`；前端“任务”页签。
- [ ] **P1T-3 自动领取**：`claimRestaurantTask(id, doShared)`，`doShared = shareMultiple > 1 && 分享流程可用`；
  新开关 `restaurant_auto_task_claim`（默认关，遵循 `AGENTS.md`）。
- [ ] **P1T-4 自动完成条件**：
  - 先做**被动识别**：任务描述/params 指向“掌握某菜/研发某菜/达到某等级”时，读 `getRecipeProgress` 与餐厅状态判断是否已达成；
  - 再决定是否做“主动推进”（研发/补菜/升级），有资源消耗前必须用户确认或开关显式开启。
  - 把“29 级主菜”作为验收样例：目标达成 → 自动可领取 → 自动领取（带分享）→ 任务列表刷新。
- [ ] **P1T-5 分享加倍**：复用 `share.ts` 的 `reportShare`（餐厅对应 `field_1/field_4` 需确认），
  失败降级为 `do_shared=false` 并在日志里说明，不重复领取。
- [ ] **P1T-6 活跃度奖励**：`ClaimDailyReward(type, point_ids)` 的餐厅参数确认后再接；先展示。

**验收**：fixture 驱动单测（不要连真实服务）；`share_multiple>1` 时必须 `do_shared=true`；
`share_multiple<=1` 时必须 `false`；重复领取、已领取任务不重复发请求。

---

## 五、P1：分享（同农场）

### 5.1 目标
把农场的每日分享链路接到餐厅：`CheckCanShare → ReportShare(field_1, field_4) → ClaimShareReward`。

### 5.2 子任务
- [ ] **P1S-1 确认餐厅分享场景号**：`ReportShareRequest{field_1, field_4}` 里餐厅用哪组值（农场每日礼包是 `1/42`，
  青梅是 `11/215`，琼酿换万金是 `32/216`）；从客户端/抓包确认，**不得猜测**。
- [ ] **P1S-2 资源分享入口**：餐厅分享（如菜谱/餐厅页分享按钮）统一调 `reportActivityShare(source, scene)`；
  对应每日奖励读取 `CheckCanShare`。
- [ ] **P1S-3 自动开关**：`restaurant_auto_share`（默认关）；每日一次，失败退避，重复点击/定时并发在锁内。
- [ ] **P1S-4 测试**：分享参数与农场的回归（不能改变农场已有 `1/42` 分享行为），每日去重。

---

## 六、P2：商城（同农场）

### 6.1 目标
餐厅内“家具商城/物品商城”复用农场商店能力：列出商品（名称+图+价格+限购+解锁状态）、可购买、写操作受校验。

### 6.2 现状
- `shoppb.proto`：`ShopProfilesRequest{global_scene_id}`、`ShopProfile{shop_id,shop_name,shop_type,global_scene_ids}`、
  `GoodsInfo{id,bought_num,price,limit_count,unlocked,item_id,item_count,conds,discount_*,owned}`。
- `mallpb.proto`：`MallService.GetMallListBySlotType{slot_type,global_scene_id}`、`Purchase`。
- 餐厅侧已读：`GetBuildInventory.furniture_goods / skin_goods`（家具商品/皮肤商品），以及 `RestaurantConfig.items`。
- **待确认**：餐厅商店是否 `ShopProfiles` 返回 `global_scene_ids` 含 `3`，还是仅用 `GetBuildInventory` 的商品列表。
- 农场商店实现可复用：先 grep `getShopGoodsById` / `ShopService` 看看现有 farm 购买链路。

### 6.3 子任务
- [ ] **P2M-1 商品归一化**：家具商品/皮肤商品/餐厅物品合并成一份 DTO（id、名称、图标、价格、限购、已购、限购类型、
  解锁条件、促销价/结束时间），并按 `RestaurantConfig.items` 补名称图标；
- [ ] **P2M-2 购买写操作**：复用农场商店 `BuyGoods` 类调用（需按 `global_scene_id=3` 确认）；后端校验余额/限购/解锁；
  钻石类付费资源沿用现有拒绝逻辑，不放宽；
- [ ] **P2M-3 自动开关**：`restaurant_auto_buy_furniture` / `restaurant_auto_buy_skin`（默认关、需显式指定预算）；
- [ ] **P2M-4 页面**：商店页签（价格、限购、已拥/未解锁、折扣到期时间）。

---

## 七、P2：仓库（升级）

- [ ] **P2W-1 已拥有家具列表**：展示 `GetBuildInventory.furnitures`（实例、等级、皮肤、位置），支持按家具/皮肤/类型筛选。
- [ ] **P2W-2 物品名称/图标补全**：仓库里非家具物品（编号 180xxxxx/其他）通过 `RestaurantConfig.items` + `describe` 解析，
  未知编号保留原值并标“未收录”。
- [ ] **P2W-3 家具升星/升级入口**：`UpgradeFurniture{instance_id}` 报价 → 确认 → 执行（与 P0-5 共用）。
- [ ] **P2W-4 库存上限**：`GetFurnitureLimits` 与 `owned_by_furniture_type` 的 `owned/limit` 展示修正（当前页面类型 id 未翻译为家具类型名）。

---

## 八、P3：工作（员工 / 偷师）

- [ ] **P3W-1 员工管理**：`HireStaff{targets[]}`、`ChangeStaffJob{employment_id,job}`、
  `PreviewDismissStaff`/`DismissStaff`、`PreviewResignEmployment`/`ResignEmployment`、
  `ClaimWage{employment_ids[]}`、`ClaimEmploymentReward{employment_ids[]}`。
- [ ] **P3W-2 偷师**：`GetStudyCandidates`、`DispatchStudy{host_gid,dish_id,host_type}`、`RecallStudy{dispatch_id}`、
  `PayStudyTuition{dispatch_id}`、`EvictLearner`（已有预览+驱逐）。
- [ ] **P3W-3 自动开关**：先只做领取类（`restaurant_auto_claim_wage`、`restaurant_auto_claim_employment_reward`），
  雇佣/解雇/派遣等改动账号状态的动作需单独开关且默认关。

## 九、P3：菜谱（研发 / 试验 / 解锁）

- [ ] **P3R-1 研发**：`ResearchRecipe{dish_id}`、`SpeedUpRecipeResearch{dish_id,count}`、`RevealRecipe{dish_id}`、
  `TrialRecipe{dish_id}`、`SelectCuisine{cuisine_id}` 的报价/校验/写操作；
  `RecipeProgressOverview` 增减 `researchProgress` 倒计时展示。
- [ ] **P3R-2 菜谱性价比**：用 `research_cost` / `proficiency_cap` / `sell_price` / `exp`（已在 `RestaurantConfig.json`）
  算“研发回本时间”，辅助 P0 的选菜。
- [ ] **P3R-3 自动开关**：`restaurant_auto_research`（默认关；消耗资源前显示预算）。

## 十、延后

- **开业大吉 / 爆单计划**：活动类，按 `AGENTS.md` 的活动窗口（开始/结束/更新日期）+ 读取协议边界 + 开关自动关闭；
  在 P0/P1 落地后单独开活动分支，不混入餐厅主流程。

---

## 十一、横切关注点（所有任务都要遵守）

1. 真机/抓包优先：协议不靠“想当然”；新增 RPC 先确认 service/method/字段号，再写代码。
2. 手工操作与自动化复用同一后端动作与前置校验；前端不另写一套。
3. 自动动作先默认关闭，设总开关 + 子开关；设置页按活动/动作分组。
4. 任何写操作后，前端要刷新源数据（同一份状态不能长期显示旧值）。
5. 新代码需有测试或静态契约引用（`core/tests/current-change-coverage.test.js` 会检查未提交的源码改动）。
6. 图片资源统一放 `web/public/restaurant/assets/`，文件名与映射一一对应；映射表记录 sha256。
7. 未验证的页面交互由用户人工验收；不运行真实账号操作。
8. **轮询互斥（用户 2026-12-31 强调）**：农场 / 牧场 / 餐厅的轮询**不能同时进行**，否则可能被风控。
   注意当前实现：牧场 `inScene` 会 `loginGameScene(2)` 并把全局场景切到牧场并在 finally 切回，
   餐厅读接口在餐厅场景；农场 `farm_tick`/好友 `friend_tick` 与 `ranch_routine`/`restaurant_routine`
   目前只靠「等网关空闲 + 除首轮农场/好友完成前不启动」做门的，**没有硬性互斥**。
   需要改成：进入任一场景的轮询任务时持「场景独占锁」，其它场景的轮询（农场/好友/牧场/餐厅、图鉴等场景相关任务）
   一律等待/顺延；餐厅与牧场之间也要互斥（两者会切换全局场景）。
   **✅ 2026-12-31 已实现**：新增 `services/scene-section.ts`（`runInSceneSession(scene, run)`）：
   统一调度 `runUnifiedTick` 里 farm → friend → ranch → restaurant 四个场景会话串行执行
   （后到者排队等待，最多等 2 分钟，超时本轮跳过不执行）；跨场景嵌套直接抛 `SCENE_BUSY`；
   同一时刻只允许一个场景会话活跃。测试 `scene-section.test.js`（4 用例）。
9. 账号进程启动失败不是代码问题而是登录态：旧 Code 被服务端 400 拒绝后进程立刻退出；
   需要从 QQ 农场助手重新同步 Code（对 QQ 账号而言没有自动换码；自动连回只对已绑定微信长凭据的账号生效）。
   服务本身（面板 3007）没起时先看 `core/data/logs/combined.log` 的最后几行：若是 “Unexpected server response: 400”
   → 去助手重新同步 Code；若是端口占用/依赖错误再按 start.bat 输出处理。

## 十二、下一步（建议立刻做）

1. **P0-1 装修数据归一化**（补 `grid_size/place_layer/type` 到 layout 响应）——无风险、立刻能做。
2. 同时准备 **P0-2 装修度计算引擎** 的纯函数与单测（依赖 `DecorScore`/`DecorLevelReward`/商品表，不依赖真机）。
3. 然后做 **P1T-1 / P1S-1** 的抓包确认（需要你开一次 QQ 农场餐厅任务面板），确认后再写任务与分享代码。

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-31 | 初版：梳理现状与 P0–P3 优先级；P0=装修（2.5D+装修度计算），P1=任务/分享，P2=商城/仓库，P3=工作/菜谱，活动延后 |
| 2026-12-31 | P0-1/P0-2/P0-3 完成（离线验证）：地图/区域配置提取、家具网格归一化、装修度计算引擎（口径经抓包验证）、2.5D 布局图与装修度面板；测试 `restaurant-decor.test.js`（9 用例） |
| 2026-12-31 | 用户反馈：① 服务/账号进程开不起来（旧 Code 400 一次性；非代码问题）② 农场/牧场/餐厅轮询不得并发，否则可能风控 → 场景独占轮询锁已实现 |
| 2026-12-31 | P0-4/P0-5/P0-6 完成（离线验证）：moveFurniture/expandLayout/upgradeFurniture/switchLayout/renameLayout、编辑面板、扩容/升级按钮、restaurant_auto_layout 自动布置；测试 `restaurant-decor.test.js`（12 用例） |
| 2026-12-31 | **仓库整体合并上游**（muyuewang/qq-farm-bot-404 @3697b9ac，提交 9e8125b5）：餐厅整体采用上游实现，本地自研餐厅（后端 services/restaurant/*、restaurant-routes、提取脚本、配置、6 个面板、4 个测试）已删除；上游含 11 个页签、等距装修编辑器、任务面板、全套自动化；保留本地 admin-token、scene-section 场景独占锁、微信定时换码 |
