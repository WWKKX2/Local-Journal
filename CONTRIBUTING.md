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

---

## 本地开发

```bash
git clone <repo-url>
cd <repo>
npm start          # 启动零依赖静态服务器 → http://127.0.0.1:8000
```

不需要 `npm install`——这个项目没有任何依赖。

> **为什么必须起服务？** 浏览器在 `file://` 协议下会因为 CORS 拒绝加载 ES Modules。直接双击 `index.html` 会白屏。

测试：

```bash
npm test           # 语法检查 + 依赖图 + 零网络审计 + 行为冒烟测试
npm run test:syntax
npm run test:smoke
```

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
├── <feature>.js      # 各界面模块（editor / list / sidebar / search / insights / ...）
├── dialogs.js        # 通用弹层
├── icons.js          # 内联 SVG 图标
└── utils.js          # 无状态的纯函数工具
```

几条实践约定：

1. **单个文件不超过 400 行。** 超了就按职责拆。
2. **模块间不直接调用，优先走事件总线。** 例如编辑器要删除当前日记，是 `bus.emit(EV.ACTION_DELETE)`，由 `app.js` 统一处理，而不是让 `editor.js` 去 import `app.js`。
3. **共享状态只在 `store.js` 里。** 改完 state 后 emit 对应事件，订阅者自行重渲染。
4. **不要在模块顶层碰 DOM。** 所有 DOM 操作放在 `mount()` 之类的函数里，由 `app.js` 调用。
5. **不要新增全局变量。** 需要跨模块的用 `bus`。
6. **注释写「为什么」，不写「是什么」。** 代码本身能说明在做什么。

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
