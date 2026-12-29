# 实现原理 · dsh-whale-danmaku

本文说明插件怎么实现的，方便二次开发。换视觉效果（鲸鱼/弹幕框/对话框）看 [CUSTOMIZE.md](CUSTOMIZE.md)，里面有可直接复制的 AI 提示词模板。

## 总体架构：双面插件

DeepSeek Harness（DSH）插件是一个 npm 包，`package.json` 里声明：

```jsonc
"dsh": {
  "bundle": { "patch": "./cordis.patch.yml" },   // 安装时插入的 bundle 层
  "client": { "platform": "web", "immediately": true, "inject": [] }
},
"engines": { "dsh": ">=0.3.0-rc.1 <0.5.0" }
```

- **Host 半侧** `lib/index.js`（ESM）：`export const inject = ["connection", "tools"]`，`apply(ctx)` 里注册 HTTP 路由和模型工具。
- **Client 半侧** `lib/client.js`（factory CJS，DSH Web UI 加载）：`apply(ctx)` 把 React 组件挂到 `shell.overlay` 插槽，订阅 `uiSession` 实时会话状态。
- 无构建步骤，`lib/` 即发布代码；纯函数（状态推导、事件差分、计价、样式分配等）都挂在 `exports` 上供单元测试直接调用。

## Host 半侧（lib/index.js）

| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/api/dsh-whale-danmaku/events?since=N` | GET | 客户端轮询主播弹幕队列（内存队列，带自增 id） |
| `/api/dsh-whale-danmaku/announce` | POST | 往队列塞一条弹幕 `{text, kind}`，kind ∈ host/user/danmaku/success/error |
| `/api/dsh-whale-danmaku/balance` | GET | 服务端用保存的 Key 请求 DeepSeek `GET /user/balance` 并回传解析结果 |
| `/api/dsh-whale-danmaku/config` | GET/POST | 读/写 DeepSeek Key 配置；GET 只回尾号，永不回全文 |

- **模型工具 `whale_announce`**：通过 `ctx.tools` 的 `defineTool` 注册，参数 `text`（必填）+ `kind`（可选）。模型在关键节点主动调用，弹幕进队列，客户端轮询到后以金色皇冠框（dm-2）飘出。注意 `defineTool` 对可选参数的写法有校验要求（不要写 `required: false` 之类不被接受的字段，以你所用 DSH 版本的 schema 为准）。
- **Key 存储**：`$DSH_HOME/dsh-whale-danmaku/config.json`，权限 `0600`；界面只显示尾号；日志永不打印 Key。环境变量 `DSH_WHALE_DANMAKU_DEEPSEEK_API_KEY` / `DSH_WHALE_DANMAKU_DEEPSEEK_BASE_URL` 可覆盖（测试时把 base URL 指向本地代理用）。
- **余额解析** `parseBalance`：取 `balance_infos` 里 CNY 项的 `total_balance / topped_up_balance / granted_balance` 与 `is_available`。`balanceStateOf` 分三档：`empty`（≤0 或不可用）、`low`（< ¥5）、`ok`。

## Client 半侧（lib/client.js）

### 会话状态与真实摘要弹幕

客户端从 `uiSession` 读实时快照（DSH 0.4 的 conversation 快照）：

- `hooks.conversation` → `views.get('chat').nodes.values()`：节点类型包括
  - `tool-call`：工具名、参数、完成/报错 → 摘要弹幕「主播正在用 bash：…」「bash 搞定了：…」
  - `assistant-step`：回复文本 → 「主播说：<摘要>」
  - `turn-tail`：本轮精确 token 用量（未缓存输入/缓存命中/输出/模型名）→ 直播收入
  - `turn-error`：错误信息 → 「报错了：<摘要>」
- `extractActivity(conversation)` 把快照抽成结构化活动，`diffRealEvents(prev, next)` 差分出新事件，避免重复播报；`summarizeToolArgs` 对参数做摘要（如 apply_patch 只提取文件名、bash 只取命令头），`truncateText` 截断，`redactSecrets` 把 key/token 样式的字符串打码——**摘要全在本地生成，不调用模型、不花 token**。
- 状态机 `deriveState(live)`：idle / thinking / working / generating / waiting / error；success 是 running→idle 且无 error 的瞬态事件（覆盖显示 6 秒），因为快照本身没有 success 状态。`diffEvents` 对状态变化生成观众词库弹幕（思考/调工具/报错/完成各有词库 `LINES`），与真实摘要混排。

### 弹幕渲染与轨道排队

- 每条弹幕是两层 DOM：外层负责水平飞行（`translateX` 线性动画，6 条轨道轮转分配），内层 chip 负责弹性入场缩放（`dm-pop`），两动画不打架。
- 爆发排队：每轨最小间隔 2.4s，排队中的弹幕不可见，避免同屏重叠堆积。
- 样式分配 `dmStyleFor(kind, rand)`：见 CUSTOMIZE.md 的映射表。密度/速度设置存 `localStorage`；遵循 `prefers-reduced-motion`。

### 直播收入计价

`costForUsage(usage, model, date)`：按 DeepSeek 官方价目（每百万 tokens）

| 模型档 | 未缓存输入 | 缓存命中 | 输出 |
| --- | --- | --- | --- |
| Flash 高峰 | ¥2 | ¥0.04 | ¥8 |
| Flash 闲时 | 半价 | 半价 | 半价 |
| Pro 高峰 | ¥9 | ¥0.3 | ¥27 |
| Pro 闲时 | 半价 | 半价 | 半价 |

高峰 = 工作日 9–12 / 14–18（北京时间，`isPeakTime`；节假日未建模）。UI 标注「估算」。账本存 `localStorage` 最近 100 轮，面板显示本轮/本场/最近 5 轮。

### 对话框生命周期

气泡是对象状态 `{kind, ...}`，四态 daily/balance/income/warn，`renderBubble` 生成 HTML。统一走 `showBubble`：出现后 10 秒（`BUBBLE_VISIBLE_MS`）自动淡出（350ms）卸载；只有新触发（状态变化、主播播报、收入结算）或点鲸鱼才再出现，出现时重启计时。面板打开时气泡隐藏且触发被跳过，关面板不自动复活。点鲸鱼的随机逻辑 `bubbleKindForClick`：低余额/钱包空空/未填 Key 优先，其余在 daily/balance/income 里随机。

## 测试方法

- `npm test`：`node --test`，覆盖 host 队列/路由/工具、余额解析与低/空分档、摘要截断脱敏、事件差分、收入高峰/闲时计价、弹幕样式分配、气泡点击优先级与时序阶段。
- 真机验证（开发时做法，供参考）：隔离 `DSH_HOME` 启动 DSH Web，`dsh plugin --profile web add <本地路径>` 安装；先用本地 mock 模型端点（OpenAI 兼容 SSE，脚本化返回 `whale_announce` tool call 与 500 错误）验证会话管线，再用真实 DeepSeek API 验证模型自发调用与余额/收入。无头 Chromium 截图逐张检查渲染。

## 已知限制

- DSH Desktop、深色主题观感未实测（弹幕/气泡按深浅背景都可读设计）。
- working/generating/waiting 状态在 DSH 0.4 快照里无对应字段，代码路径保留未触发。
- 收入为估算价（价目与高峰时段以 DeepSeek 官方为准，节假日未建模）。
- 截断的 turn（finish=length）与正常完成在快照里不可区分，可能误报 success。
