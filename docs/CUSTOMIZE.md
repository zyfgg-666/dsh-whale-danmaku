# 换装指南 · 设计你自己的鲸鱼 / 弹幕 / 对话框

本插件的全部视觉都是**纯代码**（SVG + CSS），没有图片资源，所以换装就是换代码。下面先讲每块在哪、怎么接，再给可直接复制的 **AI 提示词模板**——本项目的鲸鱼、11 种弹幕框、四态对话框就是用这些模板让 AI 设计、再接进插件的。

设计源文件保留在 [`assets/`](../assets/)：`whale-sheet.svg`（鲸鱼三表情设定图）、`danmaku-11.html`（11 种弹幕框演示页）、`bubble.html`（四态对话框演示页），可作参考或改版起点。

## 1. 主播小鱼（吉祥物）

**在哪**：`lib/client.js` 的 `whaleSvg(state)`，身体路径在 `WHALE_BODY`、三张脸在 `WHALE_FACE.normal / .success / .error`，原样内联自 `assets/whale-sheet.svg`（去掉 defs/use/id，避免多次注入冲突），`viewBox="-21 -23 48 42"` 适配原点居中坐标。浮动是 CSS `bob` 动画（上下 + 轻微摇摆）。

**状态映射**：idle/thinking/working/generating/waiting → 日常脸；success → 月牙笑眼大笑；error → X 眼 + 汗珠。

**换一只**：让 AI 按模板 B 产出 SVG，把身体与三张脸替换进 `WHALE_BODY`/`WHALE_FACE`，按你的坐标范围改 `viewBox`，宽度在 dock CSS 里调（当前 98px，注意浮动时别顶到气泡）。

## 2. 弹幕框（11 种）

**在哪**：`lib/client.js` 的 CSS 段（类名带 `dsh-whale-danmaku-` 前缀防冲突）与 `dmStyleFor(kind, rand)` 分配函数；图标为内联 SVG（鲸鱼尾巴/皇冠/对勾/雪花）。

| 类 | 款式 | 触发 |
| --- | --- | --- |
| dm-1 | 深海胶囊（鲸鱼尾巴图标） | 普通观众随机池 |
| dm-2 | 金色皇冠 | 主播说话（`whale_announce` / host） |
| dm-3 | 薄荷绿对勾 | 你自己发的弹幕 |
| dm-4 | 橙红火焰大字 | 任务成功刷屏 |
| dm-5 | 彩虹描边 | 普通随机池 |
| dm-6 | 水花气泡 | 普通随机池 |
| dm-7 | 云朵 | 普通随机池 |
| dm-8 | 星空 | 普通随机池 |
| dm-9 | 红色高能预警 | 报错 |
| dm-10 | 冰霜雪花 | 普通随机池 |
| dm-11 | 粉紫霓虹 | 普通弹幕 8% 稀有掉落 |

普通观众在 dm-1/5/6/7/8/10 间随机且不与上一条重复。增删款式：改 CSS + `dmStyleFor` 的池子即可；飞行外层与 chip 内层结构不要动（见 IMPLEMENTATION.md）。

## 3. 对话框（四态气泡）

**在哪**：CSS 段 + `renderBubble(bubble)` 生成 HTML，状态对象由 `showBubble` 驱动，10 秒自动消失。

| 状态 | 内容 | 触发 |
| --- | --- | --- |
| daily | LIVE 标签 + 状态小字 + 台词 | 状态变化、主播播报、点鲸鱼随机 |
| balance | 钱包图标 + 金色余额大数字 + 充值/赠金明细 | 点鲸鱼随机 |
| income | 上升箭头 + 绿色收入大数字 + 本轮 Token/本场累计 | 点鲸鱼随机、收入结算 |
| warn | 橙红警告 + 仅剩金额 + 金色「立即充值」按钮 | 余额 < ¥5（「平台余额少于5块，充点钱再打赏吧」）或为 0（「钱包空空」），优先于随机 |

## 4. AI 提示词模板

用法：先用模板 A 让画图 AI 出形象（或直接跳到 B 让代码 AI 画 SVG），定稿后用 B/C/D 拿代码，最后用 E 让 AI 帮你接进插件。把 `{占位}` 换成你的设定。

### 模板 A · 吉祥物形象（画图 AI，中文）

```
一只原创的{颜色}小{动物}主播吉祥物，Q版圆润造型，{正面/侧面朝右}，身体是{主色}，肚皮是{浅色}，头顶{标志性装饰}，圆眼睛带高光，微笑，脸颊有粉色腮红，扁平矢量插画风格，粗细均匀的圆润线条，纯色填充，透明背景，居中，完整全身，适合做软件插件的吉祥物图标
```

英文版（GPT/Midjourney 等）：

```
an original cute {color} {animal} mascot streamer character, chubby round body, {main color} body with pale belly, {signature accessory} on its head, round sparkling eyes, gentle smile, pink blush cheeks, flat vector illustration, clean smooth shapes, solid colors, transparent background, centered, full body, app mascot icon style
```

负面提示词：`写实照片，3D渲染，复杂背景，文字，水印，多个角色，畸形，恐怖，暗黑，模糊`

一次出齐三表情：

```
原创{颜色}小{动物}吉祥物表情设定图，同一只并排出现三次，造型完全一致：第一只日常表情，圆眼睛微笑；第二只成功表情，眼睛弯成月牙开心笑；第三只报错表情，眼睛变成叉号，嘴巴往下撇，头顶冒汗。{配色描述}，扁平矢量插画风格，透明背景，三只等距排列
```

### 模板 B · 图片 → SVG 代码（代码 AI，附上图片）

```
请把这张吉祥物图片用纯 SVG 代码复刻出来，要求：
1. 只用一个 <svg viewBox="0 0 140 100">，不要引用任何外部图片，不要用 base64
2. 用 path 贝塞尔曲线描身体、尾巴/耳朵、肚皮、头顶装饰，颜色用纯色填充，取图里的实际颜色
3. 眼睛、嘴、腮红单独成元素，方便我切换表情
4. 另外再给两个变体：成功表情（眼睛弯成月牙）、报错表情（眼睛变叉号、嘴往下撇、加汗珠），身体部分保持完全一致，只改眼睛和嘴
5. 身体共用一份定义（defs + use），三种表情各一个 g
6. 直接输出完整的 SVG 代码，不要解释
```

### 模板 C · N 种弹幕框（代码 AI）

```
帮我写一套直播弹幕 CSS，共 {N} 种款式，类名 .dm-1 到 .dm-{N}，每种长相完全不同：
1. .dm-1 普通：深海军蓝半透明圆角胶囊，亮蓝描边，白字 600，左侧 14px 内联 SVG 小图标
2. .dm-2 主播：金色描边金字，左侧皇冠图标，金色微光
3. .dm-3 自己发：薄荷绿描边，左侧对勾图标
4. .dm-4 成功爆款：无框超大粗体，橙红渐变字，带投影
5. .dm-5 彩虹：彩虹渐变描边，深色底白字
6. .dm-6 水花气泡：浅蓝半透明底，大圆角，深蓝字
7. .dm-7 云朵：白色云朵底，深蓝字
8. .dm-8 星空：深紫底，金色星星点缀
9. .dm-9 高能预警：红色切角警示牌，白字加感叹号
10. .dm-10 冰霜：冰蓝半透明底，雪花图标
11. .dm-11 霓虹：黑底，粉紫霓虹发光描边和发光字
（增删款式时保持：普通/主播/自己/成功/报错五类语义各至少一款，其余做随机池和稀有款）
共同要求：浅色深色背景都看得清；入场弹性缩放动画 scale .8→1；图标用内联 SVG 不用图片；给我完整 CSS 加 HTML 示例，每种款式各一条示例弹幕
```

先出视觉稿再写代码的话，把上面清单改成「设计 {N} 种不同样式的弹幕框效果图，深色聊天界面背景，每条样式完全不同：…」发给画图 AI 即可。

### 模板 D · 四态对话框（代码 AI）

```
帮我设计一套直播主播对话框的 CSS，共 4 种状态，类名 .bubble、.bubble-balance、.bubble-income、.bubble-warn：
1. 共同结构：深海军蓝半透明底，1px 亮蓝描边，圆角 16px，底部有小尾巴指向下方的主播，最大宽度 260px，内边距 10px 14px，柔和投影；顶部一行小标签：红色 LIVE 徽章 + 状态小字；入场动画弹性缩放加轻微上浮
2. .bubble 日常款：白色 14px 文字，行高 1.5
3. .bubble-balance 余额款：左侧钱包内联 SVG 图标，余额数字 22px 金色粗体，下方小字显示充值金和赠金明细
4. .bubble-income 收入款：绿色数字，带上升箭头图标，下方小字显示本轮 token 数和本场累计
5. .bubble-warn 警告款：橙红描边，警告图标，下方一个金色渐变充值按钮（圆角、粗体字、hover 发光），按钮是 <a> 标签
共同要求：浅色深色背景都看得清；配色与吉祥物成套（主色 {主色}、描边 {描边色}）；给我完整 CSS 加 HTML 示例，4 种状态各一个，数字和文字用占位示例
```

### 模板 E · 接入插件（代码 AI，附上你的设计代码）

```
这是 DeepSeek Harness 插件 dsh-whale-danmaku 的结构：lib/client.js 是客户端半侧，
whaleSvg(state) 渲染吉祥物（state: idle/thinking/working/generating/waiting/success/error，
三张脸 normal/success/error），dmStyleFor(kind) 分配弹幕样式类 .dm-1..dm-11
（kind: host/user/success/error/普通），renderBubble(bubble) 渲染四态对话框
（daily/balance/income/warn），气泡出现 10 秒自动消失。
我有一份新的{吉祥物 SVG / 弹幕 CSS / 对话框 CSS}（附在下面），请把它接进插件：
1. 视觉代码原样保留，只做类名加前缀 dsh-whale-danmaku-、去掉演示页样式、适配定位
2. 状态映射保持不变：success 用成功脸、error 用报错脸、其余日常脸；
   主播弹幕金框、自己发绿框、成功火焰、报错预警、普通随机池加稀有款
3. 不要改弹幕飞行外层与 chip 内层的两层结构，不要改 10 秒气泡生命周期
4. 给我改动后的完整文件，并说明改了哪几处
```

## 5. 改完自测清单

- `npm run check && npm test`
- 本地安装：`dsh plugin --profile web add /path/to/dsh-whale-danmaku`，启动 Web UI 看鲸鱼/弹幕/气泡
- 触发四态：发一条消息（日常/成功）、断网或错 Key（报错）、点鲸鱼（余额/收入/警告）
- 浅色与深色主题、窄窗口下各看一遍不溢出、不重叠
