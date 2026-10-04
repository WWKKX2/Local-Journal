> **说明**：这是本项目最初的原始需求规格书，保留在此作为设计依据与验收清单。
> 实现情况见 [README](../README.md)，未实现的部分（P2）见文末「后续计划」。

---

# 任务：构建一个纯前端、零后端的本地 Markdown 日记应用

你是一名资深前端工程师。请为我构建一个****完全在浏览器中运行、不依赖任何后端服务、不发起任何网络请求****的日记工具。界面遵循 Apple Human Interface Guidelines。请先给出技术方案与目录结构，确认后再实现。
---

## 一、硬性约束

1. ****纯前端****：只有 HTML / CSS / JavaScript，不需要 Node 运行时、不需要 Electron / Tauri、不需要本地服务器。
2. ****零网络****：运行时不发起任何 fetch / XHR / CDN 请求，不引入 Google Fonts、图标 CDN、统计脚本。所有资源本地化。
3. ****零构建（优先）****：尽量不用打包工具。用原生 ES Modules（`<script type="module">`）组织代码，浏览器直接跑。如果确实需要，也只用 Vite 且构建产物为纯静态文件。
4. ****数据主权****：日记以明文 `.md` 文件 + `assets/` 图片目录存放在用户自己选择的本地文件夹中，用户可用 Finder / 资源管理器直接查看。
5. ****依赖最小化****：第三方库总数控制在 0–2 个，且必须本地打包（下载到 `vendor/` 目录）。优先自己写。

---

## 二、技术方案

****运行方式****

- 首选：用户用 Chrome / Edge 打开本地 `index.html`（或 `python -m http.server` 起个静态服务）。
- 通过 ****File System Access API****（`showDirectoryPicker()`）让用户授权一个本地文件夹作为日记库，之后可持久化句柄（IndexedDB 存 `FileSystemDirectoryHandle`），下次打开免重复授权。
- 降级方案：若浏览器不支持，提供「导入 zip / 导出 zip」模式，数据在内存中操作，靠手动导入导出备份。
  ****编辑器****
- ****不引入 TipTap / ProseMirror / CodeMirror****。自己实现：
  - 用 `<textarea>` 或 `contenteditable` 做编辑区。
  - 实时预览：自己写一个精简 Markdown 渲染器（或用 `marked` 单文件版放进 `vendor/`，这是唯一允许的依赖之一）。
  - 工具栏按钮通过操作选区文本插入 Markdown 语法（如加粗 = 包裹 `**`）。
- 图片粘贴：监听 `paste` 事件，从 `ClipboardEvent.clipboardData.files` 取图 → 写入 `assets/` → 插入 `![](assets/xxx.png)`。
  ****存储层（自己封装一个 `storage.js`）****
- 抽象出 `readFile / writeFile / listDir / deleteFile` 接口。
- 底层实现两种：`fsaAdapter`（File System Access API）和 `memoryAdapter`（降级用）。
- 索引数据（标签、心情、置顶等）也写在 Markdown 的 YAML Frontmatter 里，或单独一个 `journal.json`，二者都行，****不要用 IndexedDB 存正文****。
  ****允许的依赖（最多 2 个，且必须是本地单文件）****
- `marked.min.js` —— Markdown 渲染（或你自己写 200 行渲染器）
- `highlight.min.js` —— 代码高亮（可选，不做也行）
- 图标：全部手写内联 SVG，不用图标库。

---

## 三、数据存储

用户选定根目录后：

MyJournal/  
├── journal.json # 配置：日记本、偏好、标签  
├── entries/  
│ └── 2026-10-01-标题.md  
├── assets/ # 图片，按内容哈希命名去重  
├── trash/  
└── templates/

text

单篇格式（YAML Frontmatter + Markdown 正文）：

id: 20261001-abc
title: 今天的标题
date: 2026-10-01
updated: 2026-10-01T21:04:10+08:00
mood: 😊
weather: ☀️
tags: [生活, 阅读]
notebook: 个人
pinned: false



正文...

图片粘贴流程：压缩（>2048px 等比缩小）→ 计算哈希 → 写入 `assets/` → 正文插入相对路径。




## 四、功能



### P0 必须实现

- Markdown 编辑 + 实时预览（可切换「编辑 / 预览 / 分屏」三模式）
  
- 标题 H1–H6、加粗、斜体、删除线、行内代码、代码块、引用、分割线、有序/无序/任务列表、链接、表格
  
- **图片：粘贴 / 拖拽 / 选择文件三种方式，自动落盘 assets**
  
- 日历视图 + 时间线列表
  
- 新建 / 编辑 / 删除（软删除进 trash）
  
- 标签增删改查 + 按标签筛选
  
- 全文搜索（遍历文件内容，高亮命中）
  
- 置顶、多日记本
  
- 心情 / 天气快捷记录
  
- 自动保存（停止输入 800ms 落盘）+ Cmd/Ctrl+S 手动保存
  
- 整库导出 zip、从 zip 导入合并
  
- 单篇导出 Markdown / HTML（图片转 base64 单文件）
  

###   P1 增强

- 「那年今日」首页回顾
  
- 连续记录天数 + 写作热力图
  
- 随机回顾按钮
  
- 模板系统（内置几个 + 自定义）
  
- 回收站 30 天清理 + 还原
  
- 版本历史（每次保存写一份到 `.history/`，保留最近 50 版，可回滚）
  
- 深色 / 浅色 / 跟随系统，平滑切换
  
- 专注模式（隐藏侧栏，当前行居中）
  
- 字数统计 + 当日目标进度环
  
- KaTeX 公式、Mermaid 图表（**可选，需本地打包，不做也行**）
  

### P2 加分

- 应用锁（WebCrypto AES-GCM 加密正文）
  
- 全局快捷键唤起快速记录
  
- 心情趋势图
  
- `[[双向链接]]` + 反向链接面板
  

---

## 五、UI 规范（Apple 风格）

**布局**

- 三栏：左侧毛玻璃侧边栏 / 中间日记列表 / 右侧编辑区
  
- 栏宽可拖拽，状态存 localStorage
  
- 顶部工具栏无边框，留足留白
  

**字体**

- `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif`
  
- 正文 16–17px / 行高 1.7；标题字距 -0.02em，字重 600–700
  
- 编辑区最大宽 680px 居中
  

**色彩**

- 强调色：亮 `#007AFF`，暗 `#0A84FF`
  
- 亮色：主区 `#FFF`，侧栏 `rgba(246,246,246,0.72)`，列表 `#FAFAFA`
  
- 暗色：主区 `#1E1E1E`，侧栏 `rgba(38,38,38,0.72)`，列表 `#252525`
  
- 分割线：`rgba(0,0,0,0.08)` / `rgba(255,255,255,0.10)`
  

**质感**

- 毛玻璃：`backdrop-filter: blur(30px) saturate(180%)`
  
- 圆角：卡片 12px，按钮 8px，标签胶囊 999px
  
- 阴影：`0 1px 3px rgba(0,0,0,0.06), 0 8px 24px rgba(0,0,0,0.08)`
  
- 过渡：`180ms cubic-bezier(0.2,0,0,1)`
  
- 悬停/选中三态齐全，删除类操作二次确认
  

---

## 六、代码组织（保持简单）

text

/
├── index.html
├── css/
│   ├── base.css        # 变量、重置、主题
│   ├── layout.css
│   └── components.css
├── js/
│   ├── app.js          # 入口、状态管理
│   ├── storage.js      # 存储抽象层（FSA + memory）
│   ├── markdown.js     # 渲染 + 语法插入
│   ├── editor.js       # 编辑器逻辑
│   ├── sidebar.js
│   ├── list.js
│   └── utils.js        # 哈希、日期、压缩图片
├── vendor/
│   └── marked.min.js   # 如有
└── README.md

- 不用框架，用原生 DOM + 一个极简的 `render()` 重渲染函数即可。
  
- 状态集中在一个 `state` 对象，变更后手动触发对应区域更新。
  
- 单文件不超过 400 行。
  

---

## 七、交付要求

1. 完整可运行代码 + README（怎么打开、怎么授权文件夹、数据在哪）。
   
2. 分阶段：脚手架 + 存储层 → 编辑器 + Markdown → 列表/日历/标签 → 搜索 → 导入导出 → UI 打磨。每阶段汇报等确认。
   
3. 验收：
   
   - 断网全部功能可用
     
   - 打开 `entries/` 目录，文件是可读 Markdown
     
   - 粘贴截图后能在 `assets/` 找到文件，刷新后图片正常显示
     
   - 导出 zip → 清空 → 导入，数据一致
     
   - 亮/暗模式无对比度问题
     
4. 不使用任何需要联网授权的 API。
   

---

##  八、开始前请先回答

1. 你选 `marked` 还是自写渲染器？理由。
   
2. `storage.js` 的接口设计和两种适配器如何切换？
   
3. 编辑器用 `textarea` 还是 `contenteditable`？各自的取舍。
   
4. 分阶段计划与每阶段验收点。
   

确认后再写代码。

text

---
**几个关键取舍说明：**
- **File System Access API 是这套方案的命门**。Chrome / Edge 支持，Firefox / Safari 不支持，所以必须保留「导入导出 zip」降级路径，否则用户数据会困在内存里。

- **不用 TipTap/ProseMirror** 能省掉一大堆依赖和构建配置，代价是富文本体验会略逊（比如没有真正的所见即所得，需要分屏或切换预览）。如果这个体验你不能接受，可以退一步只引入 `tiptap` 单包，但仍然不需要 Electron。

- **不用 React/Vue** 也能做，原生 DOM 对这个规模的应用完全够。想省事可以保留 React，但那样就需要构建步骤，跟「零构建」冲突，你得二选一。

- 如果你希望双击 `index.html` 就能跑（`file://` 协议），注意 ES Modules 在 `file://` 下会被 CORS 拦，需要起个本地静态服务（`python -m http.server` 一行搞定）。这个要在 README 里写清楚。
