# wechat-game

三人 `510K` 扑克牌游戏 monorepo，目标是做成偏动漫卡通、拟物牌桌风格的 Web / H5 版本，支持桌面浏览器、手机横屏和平板浏览器。

## 项目结构

- `apps/web`
  - React + Vite 的 H5 对局前端
- `apps/server`
  - Fastify + Socket.IO 实时房间服务
- `packages/game-core`
  - 510K 规则、牌型检测、压制比较、发牌与引擎状态流转
- `packages/protocol`
  - 前后端共享协议类型
- `docs`
  - 交接文档与过程说明

## 当前已实现

- 游戏桌面 UI
  - 牌桌主舞台、顶部 HUD、阶段播报、结算层、角色座位区
- 手牌与交互
  - 点击选牌
  - 按住后横向拖选 / 取消
  - 触控设备下的横向手牌滑动
  - 选牌后牌型识别与“智能收束”提示
- 规则与牌型
  - 单张、对子、三张、三带一、三带对
  - 顺子、连对
  - 飞机、飞机带单、飞机带对
  - 四带二单、四带两对
  - 炸弹、王炸
  - 同花 510K、杂花 510K
  - 大王可正确压住小王
- 实时联机
  - 访客会话
  - 指定 `roomId` 入房
  - Bot 补位与真人接管 Bot 位置
  - 叫分 / 抢庄
  - 实时出牌、过牌、提示、再来一局
  - 断线重连恢复
- 音频与提示
  - 正式语音包优先，TTS 兜底
  - 快捷语音
  - 高价值牌型独立音效
  - 牌桌文案与系统状态分层
- 后台基础能力
  - 房间状态和访客会话最小持久化
  - `quick_voice` 限流
  - `/healthz` 与 `/debug/state` 运行态接口

## 本地运行

### 1. 安装依赖

```bash
npm install
```

### 2. 启动前端

```bash
npm run dev:web
```

默认地址：

- 前端开发页：`http://127.0.0.1:5173/`

### 3. 启动服务端

```bash
npm run dev:server
```

默认地址：

- 服务端：`http://127.0.0.1:3000/`
- 健康检查：`http://127.0.0.1:3000/healthz`
- 调试状态：`http://127.0.0.1:3000/debug/state`

### 4. 生产预览

```bash
npm run build
npm run preview --workspace @wechat-game/web
```

## 常用命令

```bash
npm run typecheck
npm run test
npm run build
npm run e2e
```

说明：

- `npm run e2e` 会拉起前后端开发服务，并用 Playwright 跑一轮叫分、出牌、离线恢复 smoke。

## 服务端配置

服务端支持以下环境变量：

- `HOST`
  - 默认 `0.0.0.0`
- `PORT`
  - 默认 `3000`
- `WECHAT_GAME_RUNTIME_DIR`
  - 持久化目录，默认 `apps/server/.runtime`

前端支持：

- `VITE_SERVER_URL`
  - 前端连接的服务端地址，默认 `http://localhost:3000`

## 持久化说明

服务端会把运行时数据落到：

- `apps/server/.runtime/guest-sessions.json`
- `apps/server/.runtime/rooms.json`

这部分是“最小持久化基础”，目标是避免房间和访客会话完全依赖进程内存；不是完整的生产级数据库方案。

## 文档

- 设计上下文：`.impeccable.md`
- 进度交接：`docs/progress-handoff.md`
- 资源说明：`docs/ASSETS.md`
- 原始交接：`docs/HANDOFF.md`

## 当前重点

目前项目已经具备可运行、可联机、可继续打磨的基础。后续继续优化的重点主要是：

- 角色资源与美术精修
- 牌桌演出与动效深化
- 提示系统的策略化
- 真机浏览器兼容细调
