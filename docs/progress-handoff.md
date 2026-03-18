# 游戏进度交接文档

最后更新：2026-03-18

## 0. 交接规则

- 本文件是后续开发的**主交接文档**
- 从现在开始，每一轮：
  - 规划完成后更新一次
  - 实施完成后再更新一次
- 如果上下文丢失，优先读取：
  - `docs/progress-handoff.md`
  - `.impeccable.md`

## 1. 当前项目定位

- 目标：打造一个可部署到网站、可在手机横屏 / 平板 / 桌面运行的轻量专业 `510K` 游戏
- 视觉方向：动漫扑克牌 + 拟物牌桌 + 游戏化 HUD + 强反馈动效
- 核心平台：
  - `Web / H5`
  - 手机横屏优先
  - 平板兼容
  - 桌面浏览器可用

## 2. 当前已完成能力

### 2.1 前端桌面与交互

- 对局主页面已重构为游戏桌面，不再是普通网页分块
- 已有顶部 HUD：
  - 记牌器
  - 当前状态
  - 轮到谁
  - 领牌位
  - 局势预警
  - 多局比分条
  - 倒计时显示
- 已有强化操作区：
  - 理牌
  - 提示
  - 出牌 / 不出
  - 叫分 / 不叫
- 已有快捷语音面板
- 已有结算层，且已兼容：
  - `round_settlement`
  - `match_settlement`

关键文件：
- `apps/web/src/routes/MatchTablePage.tsx`
- `apps/web/src/styles/match-table.css`

### 2.2 手牌与触控体验

- 手牌支持点击选牌
- 手牌支持**按住后横向滑动连续选牌/取消选牌**
- 已做手机横屏、小屏平板下的手牌密度压缩
- 已补触屏提示文案

关键文件：
- `apps/web/src/components/cards/CardFan.tsx`
- `apps/web/src/components/cards/CardFan.css`

### 2.3 卡牌视觉

- 已有精致化 `CardFace`
- `5 / 10 / K` 有特殊分牌视觉
- Joker 有专属大王/小王视觉表现
- 选中 / 得分 / winner 态已可区分

关键文件：
- `apps/web/src/components/cards/CardFace.tsx`
- `apps/web/src/components/cards/CardFace.css`

### 2.4 动效与演出

- 已有：
  - 选牌上浮
  - 出牌飞入
  - 炸弹屏闪 / 粒子
  - 收分飘字
  - 可出牌按钮脉冲
  - 发牌动画演出
  - 叫分阶段横幅
  - 中央金币/收分横幅
- 已补进一步强化：
  - 左右座位头像旁物件化倒计时
  - 叫分阶段桌面聚焦 / spotlight / 轻 cinematic 层
  - 地主确认一次性舞台播报
  - 玩家侧收分金额条幅
  - 结算层 hero 抬头与行级 stagger 入场
- 已对 `prefers-reduced-motion` 做兼容

关键文件：
- `apps/web/src/components/animations/*`
- `apps/web/src/styles/match-table.css`
- `apps/web/src/routes/MatchTablePage.tsx`

### 2.5 音效与语音

- 已有合成音效：
  - 出牌
  - 不出
  - 顺子
  - 连对
  - 三带对
  - 510K
  - 炸弹 / 王炸
  - 收分
  - 回合提示
  - 结算
- 已接入**本地正式语音包优先播放**
- 如果找不到资源，会 fallback 到浏览器 TTS
- 已在本机生成一批 `wav` 语音资源

关键文件：
- `apps/web/src/audio/sfx.ts`
- `apps/web/src/audio/tts.ts`
- `apps/web/src/audio/voicePack.ts`
- `scripts/generate_voice_pack.ps1`
- `apps/web/public/audio/voice/*`

### 2.6 前端状态与玩法辅助

- 已有本地牌型判断与可出牌判断
- 已有“当前这手能不能压”的前端提示
- 已有危险位提示（报单/报双）
- 已有提示轮播
- 已有记牌器计算
- mock 模式下也补了：
  - 出牌/不出 FX
  - 音效链
  - 叫分轮转演示
- live 模式下已补：
  - 自动重连后的 `reconnect_restore`
  - 脏 session 自动清理并重新入房
  - 更明确的连接中 / 已断开 / 恢复中状态文案

关键文件：
- `apps/web/src/state/useMatchStore.ts`
- `apps/web/src/state/mockMatchState.ts`

### 2.7 协议与服务端房间

- 协议已扩展：
  - `bidding`
  - 多局 `match`
  - `actionDeadlineAt`
  - `bid_landlord`
- 服务端已补房间主流程骨架：
  - 进入 `bidding`
  - 叫分/抢庄
  - Bot 自动叫分
  - 多局积分累计
  - 多局赛点判断
- 服务端已补可靠性与可观测性：
  - `actionDeadlineAt` 驱动超时自动推进
  - 自动叫分 / 自动出牌 / 自动不出
  - 断线竞态修复
  - 房间级结构化日志
  - 空房 / 长时间无真人房间自动回收
- Socket 已支持 `bid_landlord`

关键文件：
- `packages/protocol/src/index.ts`
- `apps/server/src/rooms/memory-room-store.ts`
- `apps/server/src/socket/register-socket-handlers.ts`
- `apps/web/src/network/contracts.ts`
- `apps/web/src/network/roomClient.ts`

### 2.8 规则引擎

- 当前 `game-core` 已支持：
  - `single`
  - `pair`
  - `triple`
  - `triple_with_single`
  - `triple_with_pair`
  - `straight`
  - `consecutive_pairs`
  - `airplane`
  - `airplane_with_singles`
  - `four_with_two_singles`
  - `bomb`
  - `joker_bomb`
  - `suited_510k`
  - `unsuited_510k`
- 已有对应测试并通过

关键文件：
- `packages/game-core/src/types.ts`
- `packages/game-core/src/combo.ts`
- `packages/game-core/test/advanced-combos.spec.ts`

### 2.9 本轮最新增量（新增）

- 已新增更完整牌型：
  - `airplane_with_pairs`
  - `four_with_two_pairs`
- 已修复 live 叫分主流程里的 Bot 不响应问题：
  - 根因是 Bot 叫分误走了“禁止 Bot 客户端操作”的分支
  - 现已改为内部调用叫分逻辑
  - 本地脚本已复现验证：玩家叫 `2` 分后，另外两家会继续叫分
- 服务端 Bot / 提示优先级已同步扩展牌型
- 已把根脚本顺序改成：
  - 先 `game-core`
  - 再 `protocol`
  - 再 `server`
  - 最后 `web`
  以避免 `web` 先编译时吃到旧类型
- 已补更完整的开局/叫分演出：
  - 叫分舞台横幅
  - 地主上桌徽章
  - 赛点局结算特效骨架
  - 收分金币横幅
- 已补更强的移动端触控细修：
  - 拖选意图判定
  - 降低纵向滚动误触
  - 横屏高牌数时手牌压缩
  - 触控设备 hover 降噪
- 已把语音包进一步补到：
  - 叫分口播
  - 组合口播前缀
  - 新牌型基础口播
  - 资源优先播放，播不到再 fallback 到 TTS
- 记牌器已重做为更像“迷你扑克牌 HUD”的风格，不再是纯白统计格
- 已新增显式 `live / mock / connecting` 运行状态条，方便判断当前是否是真实房间

关键文件：
- `package.json`
- `apps/server/src/rooms/memory-room-store.ts`
- `apps/web/src/routes/MatchTablePage.tsx`
- `apps/web/src/styles/match-table.css`
- `apps/web/src/components/cards/CardFan.tsx`
- `apps/web/src/components/cards/CardFan.css`
- `apps/web/src/components/cards/CardFace.css`
- `apps/web/src/audio/voicePack.ts`
- `apps/web/src/audio/tts.ts`
- `scripts/generate_voice_pack.ps1`

### 2.10 2026-03-18 本轮继续增量（重要）

- 已修复 live 链路“显示有倒计时但服务端不推进”的问题：
  - `actionDeadlineAt` 现在不仅展示，还会驱动服务端超时自动推进
  - 叫分超时会自动按 `0` 分处理
  - 出牌超时会进入托管逻辑，自动出一手或自动不出
- 已修复断线重连与 session 恢复：
  - Web 端 socket 恢复后会自动 `reconnect_restore`
  - `RECONNECT_TOKEN_INVALID / SESSION_MISSING / ROOM_NOT_FOUND / PLAYER_NOT_FOUND` 会自动清理本地 session 再重新入房
  - 网络异常不再静默失败，`onHint / onPlay / onPass / onReplay / onBid` 都已补 `try/catch`
- 已修复服务端断线竞态与 Bot 收尾一致性：
  - 旧 socket 的 `disconnect` 不会再错误覆盖新连接状态
  - Bot 出牌/不出也会统一更新 deadline、结算与时间戳
- 已修复底牌泄露：
  - `bottomCards` 不再对公共快照明牌广播
  - 当前仅对地主本人可见
- 已继续补强 UI / 动效：
  - 叫分按钮恢复中文舞台化文案，不再是英文占位
  - 顶部分牌记牌器已改得更像条状 strip，而不是 15 宫格 HUD
  - 头像旁圆形倒计时已接入，并在最后 5 秒强化
  - 叫分阶段桌面聚焦与地主确认播报已接入
  - 玩家侧收分金额条幅已接入
  - 结算层已补更强的抬头层级、score chip 与 stagger 入场
- 已补齐缺失关键帧：
  - `wg-winbar-enter`
  - `wg-matchpoint-pulse`
  - `wg-matchpoint-aura`
  - `wg-bid-stage-kicker-float`
  - `wg-bid-crest-pop`
- 已补工程化收尾：
  - Web 侧 `contracts.ts` 现已复用 `@wechat-game/protocol`
  - `recentPlays` 已增加窗口裁剪，避免快照无限增长
  - `scripts/e2e-smoke.mjs` 已增强为覆盖 `bidding -> play -> offline/online 恢复`
- 已补多人真人房的关键基础能力：
  - 后续真人进入同一 `roomId` 时，可以直接接管 Bot 座位
  - Web 端已支持通过 `?roomId=xxxxxx&nickname=Alice` 进入指定房间
  - 房间信息区已补“邀请链接”复制按钮
  - 显式房间链接首个进入者默认不会自动补 Bot，更像真正的邀请房
  - 等待凑满 3 人时，桌面中部已有正式的 waiting 房舞台提示与已加入/待加入槽位
  - 已实测 3 个独立浏览器上下文进入同一房间，Bot 会被 `Alice / Bob` 等真人昵称替换
- 已补基础请求幂等与重复点击防护：
  - Web 端动作请求已带 `clientActionId`
  - 服务端对 `play_cards / pass_turn / bid_landlord / request_replay / quick_voice` 做了基础去重
  - Web 端对实时动作增加了 in-flight guard，避免快速连点重复提交
- 已接入基础 `sessionToken` 鉴权链路：
  - Web 端进入实时房前会先请求 `/api/guest`
  - `join_room / reconnect_restore` 已携带 `sessionToken`
  - 服务端会校验 session，有效后才允许进入 / 恢复房间
  - 服务端 join 时会以 session 中的昵称为准
- 已做真实页面验证：
  - 本地实际进入 `live` 房间
  - 手动叫 `3` 分
  - 手动出牌
  - 浏览器离线后恢复到同一 `live` 房间
  - 3 个独立上下文进入同一房间并看到真人昵称替换 Bot
  - 截图位于 `output/playwright/*`

关键文件：
- `apps/server/src/rooms/memory-room-store.ts`
- `apps/server/src/socket/register-socket-handlers.ts`
- `apps/server/src/index.ts`
- `apps/web/src/routes/MatchTablePage.tsx`
- `apps/web/src/styles/match-table.css`
- `apps/web/src/network/contracts.ts`
- `apps/web/src/network/roomClient.ts`
- `apps/web/src/state/useMatchStore.ts`
- `scripts/e2e-smoke.mjs`

## 3. 当前验证状态

已通过：

- `npm run test --workspace @wechat-game/game-core`
- `npm run typecheck`
- `npm run build`
- `npm run e2e`

额外人工验证：

- 实际打开页面进入 `live` 房间
- 手动叫分与出牌
- 浏览器离线后恢复到同一房间
- 已输出试玩截图到 `output/playwright/`

说明：
- 当前仓库处于“**可构建、可继续开发**”状态

## 4. 当前本地运行地址

- 前端开发页：`http://127.0.0.1:4173/`
- 服务端默认端口：`http://127.0.0.1:3000/`

说明：
- 如果页面是在服务端启动前打开的，前端可能会停在旧的 `mock` 会话里
- 此时刷新页面可重新进入 live 链路

## 5. 已知问题 / 当前边界

### 5.1 叫分流程

- live 链路已补 `bid_landlord` 骨架
- 已补房间级结构化日志与异常透视
- 已补超时自动推进，正常情况下不会再无限卡在叫分/出牌
- 如果再出现“我叫了分，另外两家没反应”，优先查：
  - `apps/server/src/rooms/memory-room-store.ts`
  - `apps/server/src/socket/register-socket-handlers.ts`
  - `apps/web/src/state/useMatchStore.ts`
- 另外注意：
  - 如果服务端重启导致内存房间丢失，前端会尝试清理 session 并重新入房
  - 若 live 再出问题，优先继续查：
    - `reconnect_restore` 是否成功
    - deadline 自动推进日志是否输出
    - `broadcaster` 是否有正常广播 `bid_landlord / play_cards / pass_turn`

### 5.2 规则仍未完全补齐

还没做：
- 是否支持更复杂民间变体，尚未定稿
- 扩展牌型的服务端提示策略还可以继续优化（当前已覆盖 `airplane_with_pairs / four_with_two_pairs`，但策略仍不是最终版）

### 5.3 演出还能继续强化

还值得继续做：
- 赛点局专属演出
- 更强的结算镜头、分数滚动与终局覆盖层
- 发牌动画和倒计时的节奏细修
- 记牌器虽然已继续 strip 化，但仍可继续往“与大牌卡面同套美术语言”方向统一
- “大字报”阶段演出还可继续系统化（不出 / 首出 / 赛点 / 胜负）

### 5.5 当前 UI / 功能待优化清单（新）

高优先：
- 记牌器继续统一美术语言：
  - 当前已比之前更像顶部 strip
  - 仍可继续加强卡牌材质 / 牌角 / 烫金感
- `live / mock` 状态提示还可继续强化：
  - 当前已有状态条和恢复文案
  - 后续可加更明确的“已连接服务端 / 当前为演示模式 / 正在恢复历史房间”区分
- 真正的多人真人房间能力还没补：
  - 当前已支持“真人接管 Bot 座位”
  - 当前显式 `roomId` 邀请房也已支持不自动补 Bot
  - 但还没做更完整的大厅匹配 / 房间列表 / 入房引导 UI
- 交互幂等与重复提交保护还没做：
  - 当前已落地基础 `clientActionId` 去重和前端 in-flight guard
  - 但还没有做更完整的幂等回放策略与跨重试复用
- 结算反馈还可更炸：
  - 还可以继续补数值滚动、赛点局专属覆盖层、胜负镜头

中优先：
- 动态语音口播继续减少 TTS fallback
- 手机横屏 Safari / 安卓实机继续调触控阈值
- 提示策略继续优化，让新牌型的推荐更聪明
- `sessionToken` 预留链路尚未真正接入 socket 鉴权
  - 当前基础 `sessionToken` 已接入
  - 但还没做更完整的用户身份体系与持久会话管理

### 5.4 语音包覆盖率

- 当前已覆盖高频固定播报
- 动态复杂播报仍可能 fallback 到 TTS
- 后续如果要更像正式产品，需要继续补全语音资源
- 当前脚本已可重新生成语音包：
  - `scripts/generate_voice_pack.ps1`

## 6. 当前最值得继续推进的下一步

建议优先顺序：

1. **继续做真正多人房间能力**
   - Bot 改为可选 / 不强制补满
   - 增加更正式的房间邀请 / 加入入口 UI

2. **补交互幂等与去重**
   - 继续完善跨重试 / 超时场景下的幂等回放
   - 处理更细的重复请求边界

3. **继续强化赛点/结算演出**
   - 赛点局专属覆盖层
   - 分数滚动
   - 更强终局播报

4. **手机横屏实机调优**
   - Safari / Android 浏览器触控手感
   - 平板横屏 HUD 密度

5. **继续补语音资源**
   - 动态牌型整句口播
   - 减少 TTS fallback 场景

6. **准备部署 / 鉴权**
   - 固化前后端启动方式
   - 配置线上地址 / 反向代理 / 环境变量
   - 基于现有 `sessionToken` 继续扩展到更正式的鉴权/身份体系

## 7. 恢复开发时先看哪些文件

- `docs/progress-handoff.md`
- `.impeccable.md`
- `apps/web/src/routes/MatchTablePage.tsx`
- `apps/web/src/state/useMatchStore.ts`
- `apps/web/src/styles/match-table.css`
- `apps/web/src/components/cards/CardFan.tsx`
- `apps/server/src/rooms/memory-room-store.ts`
- `apps/server/src/socket/register-socket-handlers.ts`
- `apps/server/src/index.ts`
- `apps/web/src/network/roomClient.ts`
- `apps/web/src/network/contracts.ts`
- `packages/protocol/src/index.ts`
- `packages/game-core/src/combo.ts`
- `scripts/e2e-smoke.mjs`

## 8. 一句续接提示

如果下一轮上下文丢失，直接先做这句：

> 读取 `docs/progress-handoff.md`，优先检查多人真人房间能力、交互幂等、手机横屏触控体验与剩余赛点/结算演出强化，然后继续推进部署与鉴权收口。
## 9. 2026-03-18 本轮实施计划（新增）

- 目标：直接把上一轮梳理出的高优先级问题按顺序落地，不再停留在分析阶段。
- 本轮拆分为三条并行主线：
  - 前端 UI / 多端：重构牌桌主舞台与 HUD 层级，收缩顶部信息噪音，重做手机横屏 / 平板布局，提升触控命中与结算层可用性。
  - 音频 / 文案 / 动效：修正式语音包优先链路，补语音队列与打断规则，减少 TTS 生硬切换，统一牌桌提示文案语气，并强化关键牌型反馈。
  - 后台 / 联机：补最小持久化基础、实时操作限流与更清晰的可观测性，避免房间与访客会话完全依赖进程内存。
- 本轮明确优先级：
  1. 先做 UI 壳层与移动端结构重构。
  2. 再修语音资源链路、语音 / SFX / 提示分层。
  3. 再补后台产品化基础能力。
  4. 最后统一联调与回归验证。
- 本轮执行方式：
  - 主代理直接修改 `apps/web/src/routes/MatchTablePage.tsx`、`apps/web/src/styles/match-table.css`、`apps/web/src/app/CardSlots.tsx` 等主界面文件。
  - 子代理并行负责音频链路与后台链路，完成后统一合并、回归测试、更新本文档。
## 10. 2026-03-18 本轮实施完成（新增）

- 前端 UI / 多端已落地：
  - 顶部 HUD 改为更紧凑的“牌桌播报 + 关键状态卡”结构，弱化后台式面板堆叠。
  - 桌面中心增加 `wg-stage-overlay-rail`，把房间标、舞台提示、叫分横幅、地主确认、收分横幅统一堆栈管理，减少相互遮挡。
  - 手牌区改为桌面扇形 / 触控横向滑动双模式：桌面保留展示感，手机和平板优先保证点击面与连续选牌。
  - 快捷语音面板在粗指针设备下改为底部抽屉式浮层；热键提示在触控设备下隐藏。
  - 结算层补了最大高度与内部滚动，避免低矮横屏下按钮被挤出视口。
- 音频 / 文案 / 动效已落地：
  - 修复 dev 环境语音资源直链，`/audio/voice/*.wav` 现可正常访问。
  - 语音包增加正式优先队列、打断与去重，减少 TTS 突兀接管。
  - 高价值牌型补独立 SFX 映射；倒计时 hot 状态去掉抖动警报感；“不出”改为更像盖章的表现。
  - 牌桌文案进一步收口：`金币到账` 改回 `本家收分`，快捷语音改成更偏牌桌台词。
- 追加 UI 精修：
  - 记牌器重做为更像牌桌 HUD 的暗色条带样式，不再是浅色统计宫格。
  - `510K / 5 / 10 / K` 牌角右上积分角标取消倒置，避免阅读方向反转。
  - 顶部布局进一步压缩，房间信息、记牌器、播报条与操作控制的横向比例再次调整。
- 追加规则 / 交互修复：
  - 修正大小王强度顺序：大王现在可以正确压住小王，前后端统一按大王更高处理。
  - 选中一堆牌时，前端会尝试从已选牌中智能收束出一手合法且可压制的牌型；操作区会显示“智能收束 N 张”。
  - `game-core` 已补大小王比较回归测试。
- 追加角色 / 智能收束精修：
  - 头像资源从 twemoji 占位切换为本地角色徽章 SVG，角色位现在有更明确的视觉身份。
  - 左右座位与本家区域新增称号标签、头像角标与更强的角色位层次。
  - 智能收束策略从“能压就行”改为“优先同类型、优先省资源、尽量不乱炸 510K / 炸弹 / 王炸”。
- 后台 / 联机已落地：
  - 访客会话与房间状态新增磁盘持久化基础，默认落在 `apps/server/.runtime/`。
  - `/healthz` 增加 room / session 统计，新增 `/debug/state` 查看运行态。
  - `quick_voice` 增加服务端频控与前端冷却处理，避免刷屏。
- 本轮验证结果：
  - `npm run typecheck` 通过。
  - `npm run build` 通过。
  - `npm run e2e` 通过，覆盖叫分、出牌、离线恢复。
  - 手工验证：`http://127.0.0.1:5175/audio/voice/pass.wav` 返回 `200`。
- 当前可直接查看：
  - 预览页：`http://127.0.0.1:4174/`
  - 开发页：`http://127.0.0.1:5175/`
  - 服务端：`http://127.0.0.1:3000/healthz`
