#!/bin/bash
# 拾语 macOS 一键构建脚本：在 Mac 上双击本文件（或在终端执行 bash scripts/build-macos.command）。
# 需要在 macOS 上运行；Windows/Linux 无法生成或签名 .dmg。
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "❌ 这个脚本必须在 macOS 上运行。macOS 的 .dmg、签名和公证需要苹果自己的工具（hdiutil / codesign / notarytool）。"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "❌ 没有找到 Node.js。请先安装 Node.js 24（https://nodejs.org/），然后再双击本脚本。"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if (( NODE_MAJOR < 22 )); then
  echo "❌ 需要 Node.js 22 或更高版本（推荐 24）；当前为 $(node -v)。"
  exit 1
fi

echo "==> 安装依赖"
npm ci --legacy-peer-deps
echo "==> 运行测试"
npm test
echo "==> 构建 macOS 通用安装包（Intel + Apple Silicon）"
npm run dist:mac

echo ""
echo "✅ 构建完成。DMG / ZIP 与 RELEASE_CHECKSUMS-mac.txt 位于 release/。"
echo "   如果未配置 Apple Developer ID 签名与公证，首次打开请右键 App → 打开（或系统设置 → 隐私与安全性 → 仍要打开）。"
open release || true
