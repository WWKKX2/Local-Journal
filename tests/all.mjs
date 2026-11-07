#!/usr/bin/env node
/* ==========================================================================
   all.mjs — 依次运行三个测试脚本（npm test 的入口）

   为什么不直接在 package.json 里写 `node a && node b && node c`？
   Windows 上 npm 是通过 cmd.exe 执行脚本的，`&&` 链在某些环境（尤其是注入了
   NODE_OPTIONS 的沙箱 / 某些终端）里会在中间静默中断：前两个脚本正常通过，
   第三个根本没启动，npm 却返回一个与测试无关的退出码。排查起来非常费劲。

   用 Node 显式 spawn 就没有这层不确定性，还能统一汇总失败项。
   ========================================================================== */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));

const SCRIPTS = [
  ['syntax.mjs', '语法 / 依赖图 / 零网络审计'],
  ['smoke.mjs', '行为冒烟测试'],
  ['dom.mjs', 'DOM 组装与交互绑定'],
];

const failed = [];

for (const [file, label] of SCRIPTS) {
  const started = Date.now();
  const res = spawnSync(process.execPath, [path.join(here, file)], { stdio: 'inherit' });
  const ms = Date.now() - started;

  if (res.error) {
    failed.push(`${file} 无法启动：${res.error.message}`);
    continue;
  }
  if (res.status !== 0) {
    const why = res.signal ? `被信号 ${res.signal} 终止` : `退出码 ${res.status}`;
    failed.push(`${file}（${why}）`);
    console.error(`\x1b[31m✗ ${label} — ${why}\x1b[0m`);
  } else {
    console.log(`\x1b[32m✓ ${label}\x1b[0m — ${ms}ms`);
  }
}

if (failed.length) {
  console.error(`\n\x1b[31m有 ${failed.length} 个测试脚本未通过：\x1b[0m`);
  for (const f of failed) console.error(`  · ${f}`);
  process.exit(1);
}

console.log('\n\x1b[32m全部测试脚本通过\x1b[0m');
