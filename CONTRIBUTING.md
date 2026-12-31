# 贡献指南

感谢你有兴趣参与这个项目。这是一个刻意保持**极简**的本地优先应用，所以贡献流程也尽量简单。

---

## 三条硬约束

任何改动都不能破坏这三条。CI 会自动检查，PR 模板里也有对应勾选项：

| 约束 | 含义 | 检查方式 |
|---|---|---|
| **零网络** | 运行时不允许出现 `fetch` / `XMLHttpRequest` / WebSocket / EventSource / 外部 CDN / 字体 / 图标库 | `tests/syntax.mjs` 第 4 节自动审计 |
| **零构建** | 不允许引入打包步骤。改完源码刷新浏览器就能跑 | 人工 review |
| **零依赖** | `dependencies` 必须为空。确实需要第三方库时，必须是本地化的单文件、总数 ≤ 2，并在 PR 里说明理由 | `tests/syntax.mjs` 第 5 节 + CI |

### 「零网络」的豁免：只有一个

AI 助手（润色 / 拟标题）必须联网，这与零网络直接冲突。**处理办法不是放宽规则，而是开一张可审计的白名单**：

```js
// tests/syntax.mjs
const NET_EXEMPT = new Map([['js/llm.js', 1]]);   // 文件 → 允许的网络调用处数
```

规则是硬的，别想着绕：

- **只有 `js/llm.js` 被放行，额度锁死为 1 处。** 其他任何文件出现网络调用照样失败。
- **授权额度必须与实际用量严格相等。** 往 `llm.js` 里再偷加一个网络调用，数字对不上，CI 失败。
- **白名单里的文件必须真实存在。** 删掉文件却留着豁免条目，同样失败。
- 网络 API 的检测是**正则**（`\bfetch\s*\)?\s*\(`），会同时识别直接调用与
  `(0, globalThis.fetch)(...)` 这类间接形式——不要指望换种写法混过去。

所以如果你要加的功能确实需要联网：**先把 PR 说明写清楚为什么绕不过去**，再讨论是否把它并进 `js/llm.js`（而不是又开一个新豁免）。零网络是这个项目的核心价值之一，每开一个口子都要有充分理由。

---

## 本地开发

```bash
git clone <repo-url>
cd <repo>
npm start          # 自动选空闲端口 → 起服务 → 打开浏览器
```

不需要 `npm install`——这个项目没有任何依赖。

> **为什么必须起服务？** 浏览器在 `file://` 协议下会因为 CORS 拒绝加载 ES Modules。直接双击 `index.html` 会白屏。
>
> 不想开浏览器就 `npm run serve`（固定 8000 端口，只起服务）；
> 想用手机看就 `node scripts/run.mjs --host 0.0.0.0`。
> Windows 也可以直接双击根目录的 `run.cmd`。

测试：

```bash
npm test           # 语法检查 + 依赖图 + 零网络审计 + 行为冒烟测试 + DOM 组装测试
npm run test:syntax
npm run test:smoke
npm run test:dom
```

`npm test` 走 `tests/all.mjs`，逐个 spawn 三个脚本并汇总失败项
（不用 `a && b && c`：Windows 下 npm 经 `cmd.exe` 执行，`&&` 链在部分环境会静默中断）。
新增测试脚本时记得同时加进 `tests/all.mjs` 的 `SCRIPTS` 与 `tests/syntax.mjs` 的 `REQUIRED`。

合计 821 项断言（syntax 116 + smoke 520 + dom 185）。写 AI 相关代码时：

- 测试**不联网**。`js/llm.js` 导出 `__setFetch(fn)`，在测试里注入 fetch 替身即可覆盖完整请求链路（URL / 请求头 / stream 解析 / 状态码分类 / 超时 / 取消）。
- 涉及「剥代码围栏」「清理标题」这类文本处理时，记得补**回归断言**——尤其是「日记正文里自带 ` ```js ` 代码块，不能被误删」这种边界。
- 新增 JS 文件要同步加进 `tests/syntax.mjs` 的 `REQUIRED`，否则 CI 的依赖图检查会漏掉它。

---

## 代码组织约定

```
js/
├── app.js            # 唯一入口：引导流程、事件编排、全局快捷键
├── store.js          # 全局 state + 事件总线（其他模块从这里取 state，避免循环依赖）
├── storage.js        # 存储抽象门面
├── adapters/         # 具体存储实现（fsa / memory），只被 storage.js 引用
├── library.js        # 领域层：条目 CRUD、assets、回收站、版本历史
├── markdown.js       # 渲染器 + 工具栏语法插入
├── <feature>.js      # 各界面模块（editor / list / sidebar / bigcalendar / search / insights / ...）
├── editor-menus.js   # 编辑器的三个气泡面板（emoji / 标签 / 更多菜单），从 editor.js 拆出
├── llm.js            # ⚠️ 唯一允许联网的模块：OpenAI 兼容协议的客户端
├── llm-panel.js      # 设置面板里的「AI 助手」区块
├── ai-actions.js     # 润色 / 拟标题的交互层（对比弹窗、落笔时机）
├── shortcuts.js      # 快捷键注册表：动作定义、键位归一化、冲突检测
├── shortcut-panel.js # 设置面板里的「快捷键」区块（录制 + 恢复默认）
├── weight.js         # 体重纯数据层：单位换算、BMI、目标、统计、周月聚合
├── weight-store.js   # weight.json 的读写与默认结构
├── weight-chart.js   # 体重 / BMI 折线图（手写 SVG）
├── weight-panel.js   # 体重面板：录入 + 目标 + 图表 + 列表
├── dialogs.js        # 通用弹层
├── icons.js          # 内联 SVG 图标
└── utils.js          # 无状态的纯函数工具
```

CSS 同样按关注点分：

```
css/
├── base.css          # 设计令牌、重置、亮暗主题
├── layout.css        # 三栏布局、可拖拽栏宽、专注模式
├── components.css    # 通用交互控件（按钮、胶囊、卡片、列表行、表单、弹窗、Toast）
├── calendar.css      # 日历类可视化（小日历、热力图、进度环、全屏大日历）
└── markdown.css      # 编辑区与预览区排版
```

新增样式文件后记得在 `index.html` 里加 `<link>`——`tests/syntax.mjs` 会检查有没有漏引。

几条实践约定：

1. **文件长度。** JS 模块目标 400 行以内，硬上限 600 行，超了就按职责拆。
   CSS 按关注点分文件（`base` / `layout` / `components` / `calendar` / `markdown`），
   不设行数上限——样式是线性的，行数不是可读性瓶颈，混关注点才是。

   > 目前一个文件偏大，是已知待拆项：`css/components.css`（约 1294 行）。
   > `js/editor.js` 原先也逼近上限（582 行），已通过拆出 `js/editor-menus.js` 回到 547 行
   > （仍在 600 行硬上限内；另有 9 个 JS 模块略超 400 行软目标，清单见 `docs/issues.md`）。
   > 改动 `css/components.css` 时如果顺手，欢迎拆一下。
2. **模块间不直接调用，优先走事件总线。** 例如编辑器要删除当前日记，是 `bus.emit(EV.ACTION_DELETE)`，由 `app.js` 统一处理，而不是让 `editor.js` 去 import `app.js`。
3. **共享状态只在 `store.js` 里。** 改完 state 后 emit 对应事件，订阅者自行重渲染。
4. **不要在模块顶层碰 DOM。** 所有 DOM 操作放在 `mount()` 之类的函数里，由 `app.js` 调用。
5. **不要新增全局变量。** 需要跨模块的用 `bus`。
6. **注释写「为什么」，不写「是什么」。** 代码本身能说明在做什么。
7. **纯逻辑尽量导出成纯函数。** 例如 `bigcalendar.js` 的 `buildMonthGrid()` 不碰 DOM，
   所以能在 Node 里直接单测。把计算和渲染分开，测试成本会低很多。
8. **快捷键要在注册表里登记，不要写在 `keydown` 分支里。**
   新增一个可配置快捷键 = 在 `js/shortcuts.js` 的 `ACTIONS` 加一条定义，
   再到 `app.js` 的 `SHORTCUT_HANDLERS` 加对应处理函数。设置面板会自动列出它，
   冲突检测与归一化也是白送的。
   `Esc` / `Tab` / 方向键这类基础操作不进注册表，直接在 `app.js` 里处理。
9. **存规范值，单位只做「输入/显示」的换算层。**
   例如体重一律存千克，界面才按用户选的千克/斤换算。反过来（存用户当时的单位）
   会让同一份数据混着两种量纲，换个单位看就全乱。新增任何带单位的量（身高、距离、
   金额）都按这个原则来。

---

## 加一个功能的流程

以「给日记加一个评分字段」为例：

1. **数据层**：`library.js` 的 `parseEntry` / `compose` 里加上 `rating` 字段的读写（Frontmatter 用 `stringifyFrontmatter` 序列化）。
2. **界面**：在 `editor.js` 的 `metabar` 里加控件，改动后调用 `markDirty()` 触发自动保存。
3. **列表展示**：在 `list.js` 的 `entryCard` 里加上展示。
4. **测试**：在 `tests/smoke.mjs` 的 Frontmatter 一节加往返断言。
5. **文档**：更新 `README.md` 的功能表和 `CHANGELOG.md`。

---

## 提交信息

采用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：

```
<类型>(<范围>): <简述>

类型：feat | fix | refactor | perf | docs | test | chore | ci | style
范围：editor | storage | markdown | list | sidebar | search | insights | transfer | ...
```

示例：

```
feat(editor): 支持拖拽图片到编辑区
fix(markdown): 相对路径图片被 URL 安全策略误拦
test(storage): 补充 readText fallback 语义的回归断言
```

---

## 提交 PR 之前

- [ ] `npm test` 全部通过
- [ ] 在 Chrome 或 Edge 里手工走了一遍改动路径
- [ ] 如果改了存储相关逻辑，内存模式下也验证过
- [ ] 没有破坏三条硬约束
- [ ] 更新了 `CHANGELOG.md`

---

## 关于新依赖

默认答案是「不加」。

这个项目的价值有一半来自「打开就是几个静态文件，十年后还能跑」。每加一个依赖，这份价值就少一点。

如果你确实认为某个依赖不可避免，请在 PR 描述里回答：

1. 为什么现有代码（尤其是 `markdown.js` 的 350 行渲染器）实现不了？
2. 它的体积多大？能否只取需要的部分？
3. 它是否会引入新的网络请求或构建步骤？
4. 如果它停止维护，我们能否在一天内替换掉？

---

## 报告问题

用 [Issue 模板](.github/ISSUE_TEMPLATE) 提交。缺陷报告请务必带上：

- 浏览器及版本（Firefox / Safari 不支持文件夹授权属于已知限制）
- 运行模式（文件夹模式 / 内存模式）
- 复现步骤
- 控制台报错

---

## 行为准则

参与本项目即表示你同意遵守 [行为准则](CODE_OF_CONDUCT.md)。
