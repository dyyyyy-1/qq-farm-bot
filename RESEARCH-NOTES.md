# QQ 经典农场逆向研究笔记

> 生成时间：2026-12-28
> 目标进程：`D:\QQ\QQ.exe`（PID 1308，窗口标题「QQ经典农场」）
> 启动参数：`--loadapp=mini-app --loadapp=exApp --exApp=QQEXMiniProgram --miniapp-appid=1112386029`

---

## 1. 目标定位

| 项 | 值 |
|---|---|
| AppID | `1112386029` |
| 运行环境 | QQEX 小程序（QQ PC 端） |
| 当前版本 | `1.19.0.2_20261228`（`project.config.json` → `projectname: client_1.19.0.2`；`assets/resources/import/27/270bcfa0…json` → `config.version=1.19.0.2`, `config.proto=20261228`） |
| 网关 | `wss://gate-obt.nqf.qq.com/prod/ws` |
| 连接参数 | `os=<OS>&ver=1.19.0.2&ver_proto=20261228&code=<code>&platform=qq`（源码拼接顺序：`os` → `ver` → `code`/`platform`；`ver` 来自 `config.game.version`） |
| 主入口 | `game.js`（14,118,086 字节，Cocos Creator 构建产物） |
| TSDK | `tsdk/tsdk.wasm`，161,051 字节 |
| 资源缓存 | `%APPDATA%\QQEX\miniapp\fs\979654289\1112386029\usr\gamecaches\`（315 MB，3978 json / 1903 png / 440 bin） |
| CDN | `https://cdn-resource.nqf.qq.com/release/remote/...` |
| 入口 `game.json` 分包 | `mcboot`、`rstboot`、`__ccWasmAssetSubpkg__`、`__ccWasmChunkSubpkg__` |

### 源码展开路径（Windows）

```
%APPDATA%\QQEX\miniapp\temps\miniapp_src\1112386029_3_<hash>\
```

当前存在 3 个版本目录，按 `tsdk/tsdk.wasm` 时间排序取最新：

| 目录 | 修改时间 | 文件数 | 大小 |
|---|---|---|---|
| `1112386029_3_4063580f3fbf8e3af3e7fd0baea8c236` | 2026-12-28 10:26 | 126 | 22.17 MB |
| `1112386029_3_f3faeb7857955fe4da7169179f79c137` | 2026-12-24 10:53 | 119 | 16.74 MB |
| `1112386029_3_bf968c0b46a897d084a1de0ed86e5072` | 2026-12-08 16:39 | 119 | 15.39 MB |

> 目录尾部哈希每次更新都会变化，不能写死，必须按 `tsdk.wasm` 修改时间选最新且完整（含 `game.js` / `game.json` / `tsdk/tsdk.wasm` / `assets/`）。

### 关键目录

```
1112386029_3_<hash>/
  game.js                 14.1 MB  Cocos 合并 bundle（含所有 System.register 模块）
  game.json               分包配置
  subContext.js           238 KB
  tsdk/tsdk.wasm          161 KB  TSDK（协议加解密）
  cocos-js/               Cocos 胶水层
  subpackages/            7.46 MB（mcboot、rstboot）
  assets/                 config / import 资源
  openDataContext/        开放数据域
  src/effect.bin, src/settings.9c6af.json
```

---

## 2. 客户端实际协议（从 game.js 静态读出的 protobuf 定义）

`game.js` 是 Cocos Creator 构建的 `System.register` 模块集合，protobuf 定义被静态生成在 JS 里（非反射），可直接读 `encode`/`decode` 的字段号。

### 2.1 服务端方法（ActivityService）

```js
ActivityService = 'gamepb.activitypb.ActivityService'
list(game_scene_id)      -> ListRequest / ListReply
getGroup(group_id)       -> GetGroupRequest / GetGroupReply
operate(id, cmd, params) -> OperateRequest / OperateReply   // 用 {id, cmd} + 各类 oneof 字段
setSplashed(id)          -> SetSplashedRequest / SetSplashedReply
```

### 2.2 当前版本的活动列表回包（与仓库差异所在）

```proto
// game.js 静态生成（2026-12-28 客户端）
message ListRequest {
  int32 game_scene_id = 1;
}

message ListReply {
  repeated ActivityGroup  groups         = 1;   // 字段 1 = groups
  repeated ActivitySummary all_activities = 2;  // 字段 2 = all_activities
}

message ActivityGroup {
  ActivityHead head = 1;
  repeated ActivityData children = 2;
}

message ActivityHead {
  int64  id = 1;
  int64  group_id = 2;
  int64  type = 3;
  string name = 4;
  string desc = 5;
  int64  start_time = 6;
  int64  end_time = 7;
  int64  client_id = 8;
  int32  status = 20;
  int64  splash_order = 21;
  bool   splashed = 22;
  bool   has_red_dot = 23;
  int32  settle_start_time = 24;
  repeated int32 game_scene_ids = 25;
}

message ActivitySummary {
  int64  id = 1;
  string name = 2;
  int64  start_time = 3;
  int64  end_time = 4;
}
```

对应仓库 `core/src/proto/activitypb.proto` 当前是：

```proto
message ActivityListRequest { int32 game_scene_id = 1; }   // 一致

message ActivityListReply {
    repeated ActivityData    activities        = 1;   // ← 客户端是 groups
    repeated ActivityWindow  activity_windows  = 2;   // ← 客户端是 all_activities
}
```

**结论：仓库的 `ActivityListReply` 已过期，与最新客户端不匹配。**

### 2.3 客户端 ActivityData 字段号（当前版，decode 实测提取）

```
field   1  head               ActivityHead
field 100  empty              ActivityBodyEmpty
field 101  rand_shop          ActivityBodyRandShop
field 102  shop               ActivityBodyShop
field 103  daily_signin       ActivityBodyDailySignin
field 104  draw               ActivityBodyDraw
field 105  lottery            ActivityBodyLottery
field 106  qqgroup            ActivityBodyEmpty
field 107  camp_cheer         ActivityBodyCampCheer
field 108  double_rewards     ActivityBodyDoubleRewards
field 109  friend_recall      ActivityBodyFriendRecall
field 110  mega_event         ActivityBodyMegaEvent
field 111  invite_redpacket   ActivityBodyInviteRedpacket
field 112  progress_reward    ActivityBodyProgressReward
field 113  send_gift          ActivityBodySendGift
field 114  weather_mutant     ActivityBodyWeatherMutant
field 115  pet_treasure_hunt  ActivityBodyPetTreasureHunt
field 116  charity_flower     ActivityBodyCharityFlower
field 117  random_drop        ActivityBodyRandomDrop
field 118  tech_tree          ActivityBodyTechTree
field 119  wish_sign          ActivityBodyWishSign
field 120  share_reward       ActivityBodyShareReward
field 121  milk_tea           ActivityBodyMilkTea
field 122  growth_fund        ActivityBodyGrowthFund
field 123  newbie_open        ActivityBodyNewbieOpen
field 124  task               ActivityBodyTask
field 125  invite_friend      ActivityBodyInviteFriend
field 126  global_count       ActivityBodyGlobalCount
field 127  survey             ActivityBodySurvey
field 128  add_buff           ActivityBodyAddBuff
field 129  gift_send          ActivityBodyGiftSend
field 130  maple_market       ActivityBodyMapleMarket
field 131  invite_gift        ActivityBodyInviteGift
field 132  gift_shop          ActivityBodyGiftShop
field 133  wish               ActivityBodyWish
field 134  report             ActivityBodyAnnualReport
```

各 body 消息（如 `ActivityBodyTask` / `ActivityBodySurvey` / `ActivityBodyAddBuff` /
`ActivityBodyGiftSend` / `ActivityBodyInviteGift` / `ActivityBodyGiftShop` /
`ActivityBodyGlobalCount` / `ActivityBodyWish` / `ActivityBodyShareReward` / `ActivityBodyNewbieOpen` /
`ActivityBodyMapleMarket` / `ActivityBodyAnnualReport`）在客户端里都由静态生成代码定义，需要时可按同样方法读取。

仓库 proto 的 ActivityData 使用了自己的别名（例如 `weather_bottle=105`、`charity_red_flower=116`、
`yishuhuanfu=130`、`constellation=110`、`qixi_bridge=112` 等），与客户端不同：

| 客户端字段 | 字段号 | 仓库字段 | 说明 |
|---|---|---|---|
| `weather_mutant` | 114 | （仓库用 `weather_bottle=105` / `weather_tasks=117` / `weather_research=118`） | 编号与命名都不同 |
| `charity_flower` | 116 | `charity_red_flower=116` | 编号一致，命名不同 |
| `tech_tree` | 118 | `weather_research=118` | **同号不同义，冲突** |
| `maple_market` | 130 | `yishuhuanfu=130` | **同号不同义，冲突** |
| `random_drop` | 117 | `weather_tasks=117` | **同号不同义，冲突** |
| `newbie_open` | 123 | （仓库无） | 新增，仓库完全缺失 |
| `task` | 124 | （仓库无） | 新增，缺失 |
| `invite_friend` | 125 | （仓库无） | 新增，缺失 |
| `global_count` | 126 | （仓库无） | 新增，缺失 |
| `survey` | 127 | （仓库无） | 新增，缺失 |
| `add_buff` | 128 | （仓库无） | 新增，缺失 |
| `gift_send` | 129 | （仓库无） | 新增，缺失 |
| `invite_gift` | 131 | （仓库无） | 新增，缺失 |
| `gift_shop` | 132 | （仓库无） | 新增，缺失 |
| `wish` | 133 | `wish=133` | 一致 |
| `report` | 134 | （仓库无） | 新增，缺失 |

> 这说明上游协议表还在按旧版 / 另一套命名维护，**不能直接按字段号硬合**，需要按客户端
> 静态生成的 encode/decode 逐字段重建。冲突项（118/130/117）必须特别处理，否则会把
> 服务端回包解析到错误的消息类型。

### 2.4 登录与握手（客户端源码）

```js
// 登录请求（InitLoginSystem.sendLogin）
PlayerLoginRequest.create({})
  .sharer_id, .sharer_open_id, .share_cfg_id, .scene_id, .share_key,
  .ark_biz_type, .ark_biz_param, .game_scene_id, .report_data
```

网关 URL 拼接（`G.connectServer`）：

```js
var t = [];
t.push("os="  + encodeURIComponent(e));
t.push("ver=" + encodeURIComponent(c.config.game.version));
// 编辑器模式：
if (o.accountId) {
  t.push("openID=" + encodeURIComponent(o.accountId));
  t.push("platform=editor");
} else {
  t.push("code=" + encodeURIComponent(o.platCode));
  t.push("platform=" + encodeURIComponent(c.plat.getPlatName()));
}
if (o.hostExtraData) { t.push("hostExtraData=" + encodeURIComponent(o.hostExtraData)); }
c.netWebSocket.GAME_SERADDR = o.serverIp + "?" + t.join("&");
```

- `serverIp` 在平台登录成功后设为 `config.game.defaultServer`（即 `wss://gate-obt.nqf.qq.com/prod/ws`）
- `ver` 当前为 `1.19.0.2`
- `plat.getPlatName()` 在 QQ 端返回 `"qq"`

客户端里还有一个硬编码常量（Cocos 全局）：

```js
s.decryptKey = "NQF_SHANGXIANDAMAI_#2026_SECURE"
```

该字符串出现在 `InitGlobal` 附近，是否用于 TSDK 初始化/调试加密待确认。

### 2.5 活动操作入口

```js
y.requestOperateActivity(activityId, cmd, operateParam):
    var Ie = { id: e, cmd: t };
    switch (t) { ...按 cmd 填对应 oneof 字段... }
    var Te = activitypb.OperateRequest.encode(Ie).finish();
    netWebSocket.sendMsg(Te, h.Operate, callback, p.ActivityService)
```

活动错误通过 `meta.error_code` 判断，成功后解码 `OperateReply` 并按 cmd 分发。
`ActivityService.Operate` 的请求是 `{id, cmd} + 大量 oneof 参数`，具体命令号需从客户端
`switch` 分支或抓包确认。

---

## 3. 客户端与仓库的版本/资源对比

| 项 | 仓库 | 官方（本机） | 一致？ |
|---|---|---|---|
| client version | `1.19.0.2_20261228` | `1.19.0.2` / proto `20261228` | ✅ 一致 |
| TSDK WASM | `tsdk-v3.9.0.1798376485.wasm` | `tsdk.wasm` | ✅ SHA256 完全相同（161,051 字节） |
| 网关地址 | `wss://gate-obt.nqf.qq.com/prod/ws` | 同 | ✅ |
| ActivityListReply | `activities=1` / `activity_windows=2` | `groups=1` / `all_activities=2` | ❌ 不一致 |
| ActivityData 字段 | 旧别名 + 缺 newbie_open/task/invite_friend/global_count/survey/add_buff/gift_send/invite_gift/gift_shop/report | 见 §2.3 | ❌ 不一致 |

所以：
- **引擎版本、TSDK 加密模块、网关地址、版本号这些“基础层”不需要动**；
- **活动协议层（ActivityData/ListReply）需要按最新 `game.js` 的静态定义重建**。

---

## 4. 对仓库的改造建议（待做）

1. **重建活动列表协议**
   - 把 `activitypb.proto` 中 `ActivityListReply` 改为 `groups=1` + `all_activities=2`
   - 新增 `message ActivityGroup { ActivityHead head = 1; repeated ActivityData children = 2; }`
   - 新增 `message ActivitySummary { id=1; name=2; start_time=3; end_time=4; }`
   - `types.ActivityListReply` 注册保持即可，但字段名变了，所有引用 `.activities` 的地方都要改
2. **重建 ActivityData 字段表**，按 §2.3 的字段号；对 117/118/130 三个冲突号按客户端重写
3. **更新使用方**
   - `core/src/services/activity-windows.ts`（当前读 `activity_windows`）
   - `core/src/services/activity-center.ts`（`getRanchActivityDirectorySnapshot` 读 `reply.activities.flatMap(...)`）
   - `core/src/services/activity-center/charity.ts`（读 `reply.activity_windows`）
   - `core/src/services/activity-center/travel.ts`（`types.ActivityListReply.decode`）
4. **验证**：用 `npm run inspect:cdn` / `inspect:activity-har` 或离线 decode 测试比对；
   需要真实账号的动作不要擅自执行，保持只读。

---

## 5. 本机路径速查

```
进程            D:\QQ\QQ.exe (PID 1308)
源码(最新)      %APPDATA%\QQEX\miniapp\temps\miniapp_src\1112386029_3_4063580f3fbf8e3af3e7fd0baea8c236\
主脚本          ...\1112386029_3_4063580f3fbf8e3af3e7fd0baea8c236\game.js
TSDK            ...\tsdk\tsdk.wasm
资源缓存        %APPDATA%\QQEX\miniapp\fs\979654289\1112386029\usr\gamecaches\
CDN 映射        ...\usr\gamecaches\cacheList.json
仓库            D:\qqfarm-bot
```

> ⚠️ 官方 `miniapp_src` / `gamecaches` 目录只读，不要原地修改。分析前先复制到临时目录。

---

## 6. 未完成 / 待验证

- [ ] 用真实（脱敏）回包验证 `ListReply` 的 `groups` / `all_activities` 结构
- [ ] 核对 `ActivityService.Operate` 各 cmd 的请求字段（客户端 switch 分支提取）
- [ ] 确认 `decryptKey` 的实际用途（TSDK 初始化？本地存档加密？）
- [ ] 检查 `subContext.js` 与 `cocos-js` 是否含额外业务逻辑
- [ ] 比对 `activity-center/*` 各子活动对新字段的依赖
