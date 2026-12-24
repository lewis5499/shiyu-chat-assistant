#!/bin/bash
# 拾语 macOS 本机微信一次性初始化。
# 仅在本人 Mac、本人微信账号上使用；脚本不会上传任何内容。
set -euo pipefail
cd "$(dirname "$0")"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "此脚本只用于 macOS。Windows 无需运行它。"
  exit 1
fi
if [[ "$(uname -m)" != "arm64" && "$(uname -m)" != "x86_64" ]]; then
  echo "当前 Mac 架构不在已知范围内。"
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "需要 Python 3.10 或更高版本。请先安装 Xcode Command Line Tools: xcode-select --install"
  exit 1
fi
if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'; then
  echo "需要 Python 3.10 或更高版本；当前为 $(python3 --version 2>&1)。"
  exit 1
fi
if ! command -v lldb >/dev/null 2>&1; then
  echo "没有找到 lldb。请先安装 Xcode Command Line Tools: xcode-select --install"
  exit 1
fi
if [[ ! -f wcdb_key_tool_macos.py ]]; then
  echo "缺少 wcdb_key_tool_macos.py，请在完整的 tools/wechat-local 目录中运行。"
  exit 1
fi

APP_PATH="$(mdfind 'kMDItemCFBundleIdentifier == "com.tencent.xinWeChat"' 2>/dev/null | head -n 1 || true)"
if [[ -z "$APP_PATH" || ! -d "$APP_PATH" ]]; then APP_PATH="/Applications/WeChat.app"; fi
if [[ ! -d "$APP_PATH" ]]; then
  echo "未找到 /Applications/WeChat.app。请先安装并登录 Mac 版微信 4.x。"
  exit 1
fi

cat <<'MSG'
这是 macOS 本机微信的一次性初始化，只需做一次；微信自动更新后可能需要重做。

脚本将：
  1. 退出正在运行的微信，对下面这个应用做临时 ad-hoc 重签名，并重新打开它；
  2. 在终端里等待你按提示“退出登录并重新登录”微信，以捕获本账号的数据库口令；
  3. 把口令只保存在本机 ~/.wcdb-key-tool，之后拾语可自动读取与同步。

重签名会改变微信应用的代码签名，可能影响之后的微信自动更新；仅在你自己的 Mac 上使用。
如果你不接受这一步，请现在取消，改用「选择文件 / 批量导入」。不会上传聊天内容。
MSG
printf '\n微信应用：%s\n' "$APP_PATH"
echo "如果尚未给“拾语”开启 完全磁盘访问权限，请到 系统设置 → 隐私与安全性 → 完全磁盘访问权限 中授权。"
read -r -p "确认开始？输入 yes 继续：" ANSWER
if [[ "$ANSWER" != "yes" ]]; then
  echo "已取消，未改动微信。"
  exit 0
fi

echo "==> 关闭正在运行的微信"
osascript -e 'tell application "WeChat" to quit' >/dev/null 2>&1 || true
sleep 2

echo "==> 临时重签名微信（需要管理员密码）"
if ! sudo codesign --force --deep --sign - "$APP_PATH"; then
  cat <<'MSG'
微信重签名没有成功。macOS 26 可能启用了“App 管理”保护，不能直接修改 /Applications 里的应用。
可参考 docs/SHIYU-1.3.md 的 macOS 本机微信说明，使用用户目录中的微信副本，或改用「选择文件 / 批量导入」。
MSG
  exit 1
fi

echo "==> 重新打开微信"
open "$APP_PATH"
sleep 5
mkdir -p "$HOME/.wcdb-key-tool"

cat <<'MSG'
接下来终端会启动密钥捕获（最长等待约 5 分钟）：
  1. 如果微信要求登录，先正常登录；
  2. 等终端显示正在等待后，在微信里退出登录，再重新登录；
  3. 看到“passphrase 捕获成功”后等待脚本结束。
只操作你自己的账号。若失败，可在终端重试或改用文件导入。
MSG
sudo env HOME="$HOME" PATH="$PATH" python3 "./wcdb_key_tool_macos.py" extract \
  --output "$HOME/.wcdb-key-tool/all_keys.json" --timeout 300

sudo chown -R "$(id -u):$(id -g)" "$HOME/.wcdb-key-tool"
chmod 600 "$HOME/.wcdb-key-tool/wechat-passphrase.json" "$HOME/.wcdb-key-tool/all_keys.json" 2>/dev/null || true

echo ""
echo "✅ 初始化完成。请保持微信已登录；回到拾语点击「从本机微信读取」。"
echo "   之后拾语会自动读取本机微信并在后台每 5 秒同步已导入的会话。"
read -r -p "按回车关闭窗口..." _ || true