#!/usr/bin/env node
/* ==========================================================================
   run.mjs — 一键启动
   挑一个空闲端口 → 起静态服务器 → 用系统默认浏览器打开。

   为什么需要它：浏览器在 file:// 下会因 CORS 拒绝加载 ES Modules，直接双击
   index.html 会白屏，所以本地预览必须走 http。serve.mjs 已经能起服务了，
   但它不会自动开浏览器，端口被占用时也只报错退出——这个脚本把这几步串起来。

   零依赖，只用 Node 内置模块。

   用法：
     node scripts/run.mjs                 自动选端口并打开浏览器
     node scripts/run.mjs --port 5173     指定端口（被占用时自动往后找）
     node scripts/run.mjs --no-open       只起服务，不开浏览器
     node scripts/run.mjs --host 0.0.0.0  允许局域网访问（手机也能看）
   ========================================================================== */

import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = 8000;

/* ========================= 参数 ========================= */

export function parseArgs(argv) {
  const opts = { port: 0, host: '127.0.0.1', open: true, help: false };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--no-open') opts.open = false;
    else if (a === '--port' || a === '-p') opts.port = Number(argv[++i]) || 0;
    else if (a.startsWith('--port=')) opts.port = Number(a.slice('--port='.length)) || 0;
    else if (a === '--host') opts.host = argv[++i] || opts.host;
    else if (a.startsWith('--host=')) opts.host = a.slice('--host='.length) || opts.host;
  }

  // CI 环境不弹浏览器
  if (process.env.CI) opts.open = false;
  return opts;
}

function printHelp() {
  console.log(`
  日记 · 本地 Markdown 日记本

  用法：
    node scripts/run.mjs [选项]

  选项：
    -p, --port <端口>   指定端口，默认 ${DEFAULT_PORT}；被占用时自动往后找
        --host <地址>   监听地址，默认 127.0.0.1；填 0.0.0.0 可局域网访问
        --no-open       只启动服务，不打开浏览器
    -h, --help          显示这段帮助
`);
}

/* ========================= 端口探测 ========================= */

/** 端口是否空闲 */
export function isPortFree(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}

/** 从 start 开始逐个试，返回第一个空闲端口 */
export async function findFreePort(start, host = '127.0.0.1', tries = 20) {
  for (let p = start; p < start + tries; p++) {
    // eslint-disable-next-line no-await-in-loop
    if (await isPortFree(p, host)) return p;
  }
  throw new Error(`从 ${start} 起连续 ${tries} 个端口都被占用，请用 --port 指定其它端口`);
}

/* ========================= 打开浏览器 ========================= */

/**
 * 用系统默认浏览器打开链接。
 * 打不开也不影响服务运行，所以这里只回报成功与否，不抛错。
 * 返回 Promise：spawn 成功与否是异步的（会先触发 spawn 或 error 事件），
 * 直接同步返回 true 会在系统没有 xdg-open 之类时误报成功。
 */
export function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32'
    ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];

  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    try {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
      child.once('spawn', () => { child.unref(); done(true); });
      child.once('error', () => done(false));
    } catch {
      done(false);
    }
  });
}

/* ========================= 主流程 ========================= */

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return printHelp();

  const want = opts.port || Number(process.env.PORT) || DEFAULT_PORT;

  let port;
  try {
    port = await findFreePort(want, opts.host);
  } catch (err) {
    console.error(`\n  ✗ ${err.message}\n`);
    process.exit(1);
  }
  if (port !== want) console.log(`\n  端口 ${want} 被占用，改用 ${port}`);

  // serve.mjs 从环境变量读端口与监听地址
  process.env.PORT = String(port);
  process.env.HOST = opts.host;
  await import(pathToFileURL(path.join(HERE, 'serve.mjs')).href);

  const shown = opts.host === '0.0.0.0' ? 'localhost' : opts.host;
  const url = `http://${shown}:${port}`;

  if (opts.open) {
    // 等监听回调跑完（serve.mjs 的启动横幅）再开浏览器
    setTimeout(async () => {
      const ok = await openBrowser(url);
      console.log(ok ? '  已用默认浏览器打开。\n' : `  没能自动打开浏览器，请手动访问 ${url}\n`);
    }, 250);
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
