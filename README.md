<div align="center">

# 日记 · Local Journal

**完全运行在浏览器里的本地 Markdown 日记本。没有账号，没有云端，没有后端。**

你的日记就是你自己文件夹里的几个 `.md` 文件。

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)
[![Network](https://img.shields.io/badge/network-zero-success.svg)](#零网络是怎么保证的)
[![Build](https://img.shields.io/badge/build-none-blueviolet.svg)](#设计取舍)
[![Chrome](https://img.shields.io/badge/Chrome-%E2%9C%93-4285F4.svg)](#浏览器支持)
[![Edge](https://img.shields.io/badge/Edge-%E2%9C%93-0078D7.svg)](#浏览器支持)

<img src="docs/ui-preview.svg" alt="界面示意图：左侧毛玻璃侧边栏，中间日记列表，右侧编辑区与实时预览" width="880">

</div>

---

## 目录

- [它解决什么问题](#它解决什么问题)
- [核心特性](#核心特性)
- [快速开始](#快速开始)
- [浏览器支持](#浏览器支持)
- [你的数据长什么样](#你的数据长什么样)
- [快捷键](#快捷键)
- [项目结构](#项目结构)
- [开发](#开发)
- [部署到 GitHub Pages](#部署到-github-pages)
- [设计取舍](#设计取舍)
- [零网络是怎么保证的](#零网络是怎么保证的)
- [已知限制](#已知限制)
- [常见问题](#常见问题)
- [贡献](#贡献)
- [许可](#许可)

---

## 它解决什么问题

市面上的日记应用，数据大多躺在别人的服务器上。导出功能常常是残的，格式往往是私有的，服务哪天关了，你的记录也就没了。

这个项目换一条路：**日记就是文件**。

- 打开 `entries/` 目录，里面是标准的 Markdown，记事本能打开，Git 能版本管理，脚本能处理
- 图片存在 `assets/` 里，按内容哈希命名，不会重复
- 应用本身只是这些文件的一个界面，删掉它，数据一点不少
- 运行时不发任何网络请求——你可以在完全断网的机器上写一整年

---

## 核心特性

### 写作

| 能力 | 说明 |
|---|---|
| 三模式编辑 | 编辑 / 分屏 / 预览 一键切换，编辑区最大宽度 680px 居中 |
| 完整 Markdown | H1–H6、加粗、斜体、删除线、行内代码、代码块（含轻量语法高亮）、引用、分割线、有序/无序/任务列表（可嵌套）、链接、图片、表格、`[[双向链接]]` |
| 工具栏 | 一键插入语法，选区自动包裹；支持 `⌘B` / `⌘I` / `Tab` 缩进 |
| 图片三通道 | 粘贴 / 拖拽 / 选择文件；自动压缩（>2048px 等比缩小）→ SHA-256 → 落盘去重 |
| 自动保存 | 停止输入 800ms 落盘，`⌘S` 立即保存，关闭页面前强制 flush |
| 图片灯箱 | 预览区点击图片全屏查看 |

### 组织

| 能力 | 说明 |
|---|---|
| 时间线 | 按日期分组的列表，置顶条目独立成组 |
| 日历视图 | 月历 + 当日日记，有记录的日期带圆点 |
| 全屏大日历 | 铺满整个视口的整月视图，**每格直接显示当天的日记标题、天气与心情**；点格子看当天全部日记，`←` `→` 切月份、`↑` `↓` 切年份、`T` 回到今天 |
| 多日记本 | 增删改查，删除日记本不会删日记 |
| 标签 | 增删改查 + 侧栏筛选 + 自动配色 |
| 心情 / 天气 | 快捷记录，写进 Frontmatter |
| 全文搜索 | 遍历文件内容，命中高亮 + 上下文摘要 |

### 回顾

| 能力 | 说明 |
|---|---|
| 那年今日 | 同月同日、往年今天写的东西 |
| 写作热力图 | 最近 26 周每日字数分级，四档色阶 |
| 连续记录 | 当前连续写作天数 |
| 随机回顾 | 随机翻出一篇旧日记 |
| 模板 | 内置 4 个（每日随记 / 读书笔记 / 周复盘 / 三件好事），可自定义 |
| 版本历史 | 每篇保留最近 50 版，可预览可回滚 |
| 回收站 | 软删除，30 天自动清理，可还原 |

### 外观

Apple Human Interface Guidelines 风格：毛玻璃侧边栏（`backdrop-filter: blur(30px) saturate(180%)`）、系统字体栈、三栏可拖拽栏宽、深色 / 浅色 / 跟随系统、正文字号可调、专注模式、字数统计与当日目标进度环。

### 数据

- 整库导出 zip / 从 zip 导入合并
- 单篇导出 Markdown / 自包含 HTML（图片内联为 base64，发出去就能看）

---

## 快速开始

### 1. 起一个本地静态服务

浏览器在 `file://` 协议下会因为 CORS 拒绝加载 ES Modules，所以需要一个静态服务。任选一种：

```bash
# 本项目自带（零依赖，需要 Node 20+）
npm start

# 或者用你手边已有的工具
python -m http.server 8000
php -S localhost:8000
```

### 2. 打开页面

```
http://127.0.0.1:8000
```

### 3. 授权一个文件夹

点「选择本地文件夹作为日记库」，新建一个空文件夹（比如 `MyJournal`）并选中它，允许读写权限。

授权后应用会自动在里面建好目录结构。这个文件夹的句柄会记在浏览器的 IndexedDB 里（**只存句柄，不存日记内容**），下次打开同一地址会自动恢复，不用重复授权。

> 换文件夹：左下角文件夹图标，或「设置 → 切换文件夹」。

---

## 浏览器支持

| 浏览器 | 支持情况 |
|---|---|
| **Chrome 86+** | 完整功能，可直接读写本地文件夹 |
| **Edge 86+** | 完整功能，可直接读写本地文件夹 |
| Firefox | 不支持 File System Access API，自动降级为**内存模式** |
| Safari | 同上 |

**内存模式**下数据只活在当前页面里，刷新即失。界面会给出提示，请务必用「设置 → 导出整库 zip」备份。内存模式与文件夹模式的数据格式完全一致，zip 可以双向搬运。

---

## 你的数据长什么样

```
MyJournal/
├── journal.json              # 配置：日记本、标签、偏好、每日目标
├── entries/
│   └── 2026-10-04-十月的第一个周末.md
├── assets/                   # 图片，按内容 SHA-256 命名，天然去重
│   └── 3f9a1c2b....png
├── trash/                    # 软删除的日记，30 天后自动清理
├── templates/                # 你自定义的模板
└── .history/                 # 版本历史
    └── 3f9a1c2b4d5e6f70/
        └── 2026-10-04T21-04-10-123Z.md
```

每篇日记都是标准 Markdown，头部是 YAML Frontmatter：

```markdown
---
id: 3f9a1c2b4d5e6f70
title: 十月的第一个周末
date: 2026-10-04
updated: 2026-10-04T21:04:10+08:00
mood: 😊
weather: ☀️
tags: [生活, 阅读]
notebook: 个人
pinned: false
wordcount: 328
---

## 今天做了什么

上午去了书店，翻到一本讲本地优先软件的书。
```

> 用别的工具改了这些文件？回到应用按 `F5` 重新扫描 `entries/` 即可。

---

## 快捷键

| 快捷键 | 作用 |
|---|---|
| `⌘ / Ctrl + N` | 新建日记 |
| `⌘ / Ctrl + S` | 立即保存 |
| `⌘ / Ctrl + B` | 加粗 |
| `⌘ / Ctrl + I` | 斜体 |
| `⌘ / Ctrl + K` | 聚焦搜索框 |
| `⌘ / Ctrl + ⇧ + F` | 专注模式 |
| `Esc` | 关闭弹层 / 退出专注模式 |
| `Tab` | 编辑区内插入两个空格 |

大日历打开后由它自己接管键盘：`←` `→` 切换月份，`↑` `↓` 切换年份，`T` 回到今天，`Esc` 关闭。

---

## 项目结构

<img src="docs/architecture.svg" alt="五层架构：界面层、逻辑层、存储抽象层、适配器层、落盘层" width="700">

```
.
├── index.html
├── css/
│   ├── base.css          # 设计令牌、重置、亮暗主题
│   ├── layout.css        # 三栏布局、可拖拽栏宽、专注模式
│   ├── components.css    # 按钮、胶囊、卡片、列表行、表单、弹窗、Toast
│   ├── calendar.css      # 小日历、写作热力图、进度环、全屏大日历
│   └── markdown.css      # 编辑区与预览区排版
├── js/
│   ├── app.js            # 入口：引导流程、事件编排、全局快捷键
│   ├── store.js          # 全局 state + 事件总线
│   ├── storage.js        # 存储抽象门面
│   ├── adapters/
│   │   ├── fsa.js        # File System Access API 适配器
│   │   └── memory.js     # 内存降级适配器
│   ├── idb.js            # 极简 IndexedDB 封装（只存目录句柄）
│   ├── library.js        # 领域层：条目 CRUD、assets、回收站、版本历史
│   ├── markdown.js       # 自研渲染器 + 工具栏语法插入
│   ├── editor.js         # 编辑区
│   ├── images.js         # 图片管线
│   ├── list.js           # 时间线 / 日历 / 回收站
│   ├── bigcalendar.js    # 全屏大日历模式
│   ├── sidebar.js        # 侧边栏
│   ├── search.js         # 全文搜索
│   ├── insights.js       # 那年今日 / 热力图 / 随机回顾
│   ├── versions.js       # 版本历史
│   ├── templates.js      # 模板系统
│   ├── settings.js       # 设置面板
│   ├── transfer.js       # zip / Markdown / HTML 导入导出
│   ├── dialogs.js        # 弹窗、确认框、Toast、灯箱
│   ├── icons.js          # 内联 SVG 图标
│   └── utils.js          # 哈希、日期、Frontmatter、图片压缩
├── vendor/
│   └── fflate.min.js     # 唯一的第三方依赖（本地打包，仅用于 zip）
├── scripts/
│   └── serve.mjs         # 零依赖静态服务器
├── tests/
│   ├── syntax.mjs        # 语法 / 依赖图 / 零网络审计
│   └── smoke.mjs         # 行为冒烟测试
└── docs/
    ├── REQUIREMENTS.md   # 原始需求规格书
    ├── architecture.svg
    └── ui-preview.svg
```

---

## 开发

```bash
git clone <repo-url>
cd <repo>
npm start          # → http://127.0.0.1:8000
npm test           # 跑全部检查
```

**不需要 `npm install`**——这个项目没有任何依赖，`package.json` 里只有几个 script。

### 测试覆盖

`npm test` 等于依次跑这两个脚本：

| 脚本 | 检查内容 |
|---|---|
| `tests/syntax.mjs` | 22 个模块语法可解析 · 依赖图从入口完全可达且无孤儿 · `index.html` 引用的资源全部存在（含 CSS 漏引检测）· **零网络审计**（禁止 `fetch` / `XMLHttpRequest` / WebSocket / 外部 `src`·`href` / CSS `url(http`）· **依赖数量审计**（`dependencies` 必须为空）· 仓库文件完整性 |
| `tests/smoke.mjs` | 渲染器（含 XSS 与危险 URL 拦截）· Frontmatter 往返 · 工具函数 · 存储抽象层（含 `readText` fallback 语义回归）· 领域层（新建 / 改名重命名 / 置顶排序 / 软删除还原 / 版本历史 / 模板 / 标签统计）· 大日历网格计算（跨月边界、同天归组与排序、统计口径） |

浏览器专属的部分（File System Access API、`createImageBitmap`、DOM 交互）不在自动化覆盖范围内，需要手工验证。

### 加新功能的流程

见 [CONTRIBUTING.md](CONTRIBUTING.md#加一个功能的流程)。核心约定是：单个文件不超过 400 行、模块之间走事件总线而不是互相 import、共享状态只放在 `store.js`。

---

## 部署到 GitHub Pages

仓库已内置 [`.github/workflows/pages.yml`](.github/workflows/pages.yml)。步骤：

1. 把代码推到 `main` 分支
2. 仓库 **Settings → Pages → Source** 选 **GitHub Actions**
3. 之后每次推送到 `main` 都会自动部署

部署后的地址是 `https://<用户名>.github.io/<仓库名>/`。这是 HTTPS，`showDirectoryPicker()` 可以正常工作。

---

## 设计取舍

### 为什么自己写 Markdown 渲染器，不用 marked？

项目把「零依赖 + 零网络」放在最高优先级。`marked` 虽稳，但要引入一个 40KB 的第三方文件，还得处理它的转义策略。自己写（约 350 行）能完全掌控输出结构，顺手做了两件事：

1. **从根上杜绝 XSS**：先整体 HTML 转义，再插入自有标签，而不是先渲染再消毒
2. **URL 白名单用黑名单实现**：只拦 `javascript:` / `vbscript:` / `file:` / `blob:`，`data:` 仅放行 `data:image/`。这样 `assets/xxx.png` 这类相对路径不会被误伤

省下来的依赖名额给了 `fflate`（zip 导入导出），正好卡在「最多 2 个依赖」的上限之内。

### 为什么编辑器用 textarea 而不是 contenteditable？

**中文输入法是决定性因素。** `contenteditable` 在 IME 组合输入（拼音候选、联想）时极易出现光标跳动、内容重复、撤销栈断裂——对中文用户是硬伤。

此外 `textarea` 还白送：原生撤销/重做、原生选区 API（工具栏插语法只需改 `selectionStart/End`）、天然无 XSS 风险。

代价是没有真正的所见即所得。用「编辑 / 分屏 / 预览」三模式补上——这本来也是需求里的 P0。

### 为什么不用 React / Vue？

原生 DOM 对这个规模的应用完全够用，而且能保住「零构建」这条约束——改完源码刷新浏览器就能看到效果，不需要等编译。

代价是重渲染要手动管理。这里的做法是把状态集中在 `store.js` 的一个 `state` 对象里，改完 emit 对应事件，订阅者自己重渲染。对一个单页工具来说，这个复杂度完全可控。

### 为什么 IndexedDB 只存句柄？

浏览器规定 `FileSystemDirectoryHandle` 必须存在 IndexedDB 里才能跨会话恢复。但日记**正文**永远不进 IndexedDB——那是私有格式，会把你锁死在浏览器里。

所以：句柄进 IndexedDB，正文进你选的文件夹。浏览器数据清了，句柄没了，重新授权同一个文件夹就接着用，一个字都不丢。

---

## 零网络是怎么保证的

不是靠自觉，是靠 CI 每次提交自动审计。`tests/syntax.mjs` 会扫描全部源码，出现以下任何一项就直接失败：

- JS 中的 `fetch(` / `XMLHttpRequest` / `sendBeacon` / `new WebSocket` / `new EventSource` / `importScripts(` / `serviceWorker.register`
- `index.html` 里任何 `src=` 或 `href=` 指向 `http(s):`
- CSS 里的 `url(http...)` 或 `@import url(http...)`
- `package.json` 的 `dependencies` 非空

所以：

- 图标全部是手写内联 SVG（`js/icons.js`），没有图标字体、没有 sprite
- 字体用系统字体栈 `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", ...`，不加载任何 webfont
- 正文里写 `![](https://...)` 的外部图片会被**刻意跳过**，只显示占位说明——这是唯一一处"看起来像缺功能"的设计，但它是有意的

---

## 已知限制

- **Firefox / Safari 无法直接读写本地文件夹**，只能走内存模式 + zip 备份。这是浏览器能力限制，不是应用缺陷。
- **必须起本地静态服务**，`file://` 下 ES Modules 会被 CORS 拦截。
- **搜索是线性扫描**：每次搜索遍历所有条目正文。几千篇以内很快；上万篇时启动会把所有正文读进内存，会明显变慢。
- **外部图片不加载**（见上）。
- **版本历史每次保存前写一份**：频繁编辑会产生较多历史文件，每篇上限 50 版自动滚动清理。
- **没有移动端适配**：三栏布局在窄屏下只是把侧栏折叠，没有做真正的响应式重排。
- **没有自动化端到端测试**：浏览器专属路径依赖手工验证。

---

## 常见问题

<details>
<summary><b>双击 index.html 打开是白屏 / 控制台报 CORS 错误</b></summary>

浏览器不允许在 `file://` 下加载 ES Modules。用 `npm start` 或 `python -m http.server 8000` 起个静态服务，然后访问 `http://127.0.0.1:8000`。
</details>

<details>
<summary><b>每次打开都要重新授权文件夹</b></summary>

浏览器出于安全考虑会在一段时间后让授权失效。欢迎屏会出现「继续使用「你的文件夹名」」按钮，点一下就行。如果连这个按钮都没有，说明句柄记录被清了（比如清了浏览器数据），重新选一次同一个文件夹即可——文件一直都在，不会丢。
</details>

<details>
<summary><b>换电脑 / 换浏览器怎么迁移</b></summary>

把整个 `MyJournal` 文件夹拷过去，在新环境重新授权这个文件夹。或者用「导出整库 zip」→「从 zip 导入」。
</details>

<details>
<summary><b>能直接用 Git 管理这些日记吗</b></summary>

可以，这正是设计目标。`entries/` 里就是普通 Markdown，`.history/` 里的版本文件也是。建议在 `.gitignore` 里排除 `assets/`（如果图片大的话）。
</details>

<details>
<summary><b>为什么我的图片在预览里是空的</b></summary>

三种可能：① 图片文件在 `assets/` 里被手动删了；② 正文里写的是外部 URL（离线模式不加载）；③ 路径写错了。正文里的图片路径应该是 `assets/<hash>.png` 这种相对路径。
</details>

<details>
<summary><b>可以加密日记吗</b></summary>

还没做。P2 计划里有基于 WebCrypto AES-GCM 的应用锁，见 [CHANGELOG](CHANGELOG.md#未发布)。
</details>

---

## 贡献

欢迎提交 Issue 和 PR。动手前请先读 [CONTRIBUTING.md](CONTRIBUTING.md)，重点是三条硬约束（零网络 / 零构建 / 零依赖）和代码组织约定。

- [报告缺陷](../../issues/new?template=bug_report.yml)
- [提出功能建议](../../issues/new?template=feature_request.yml)
- 参与本项目即表示同意遵守 [行为准则](CODE_OF_CONDUCT.md)

---

## 许可

[MIT](LICENSE) © 2026 WWKKX2

---

<div align="center">
<sub>你的日记，应该属于你自己。</sub>
</div>
