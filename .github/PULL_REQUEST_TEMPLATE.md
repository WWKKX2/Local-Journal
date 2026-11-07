## 这个 PR 做了什么

<!-- 一两句话说明。如果是修 bug，请附上对应的 issue 编号，例如 Closes #12 -->

## 改动类型

- [ ] 缺陷修复
- [ ] 新功能
- [ ] 重构 / 性能优化
- [ ] 文档
- [ ] 其它

## 硬约束检查（必填）

本仓库有三条不能破的约束，任何 PR 都必须满足：

- [ ] **零网络**：没有新增 `fetch` / `XMLHttpRequest` / WebSocket / 外部 CDN / 字体 / 图标库。
      唯一的豁免是 `js/llm.js`（额度锁死 1 处，`tests/syntax.mjs` 会逐条比对）。
      如确需新增联网，已在下方「备注」里说明理由，**没有**私自扩大白名单
- [ ] **零构建**：没有引入打包步骤，源码仍可用 `index.html` + ES Modules 直接运行
- [ ] **零依赖**：`dependencies` 仍为空；若确实需要第三方库，必须是本地化的单文件且总数 ≤ 2，并在 PR 描述里说明理由

## 自测

- [ ] `npm test` 全部通过（等价于 `node tests/syntax.mjs && node tests/smoke.mjs && node tests/dom.mjs`）
- [ ] 在 Chrome 或 Edge 里手工验证过改动路径
- [ ] 若改动涉及 File System Access API，同时在内存模式下验证过降级行为

## 截图 / 录屏

<!-- UI 改动请附上前后对比 -->

## 备注

<!-- 需要 reviewer 特别关注的地方、已知的取舍、后续要跟进的事 -->
