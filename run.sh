#!/usr/bin/env sh
# ============================================================
#  macOS / Linux launcher
#  双击（macOS 可在「终端」里 ./run.sh）或直接执行本文件即可。
# ============================================================
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  [X] 没有找到 Node.js。本项目需要 Node.js 20 或更高版本。"
  echo "      下载：https://nodejs.org"
  echo ""
  exit 1
fi

exec node scripts/run.mjs "$@"
