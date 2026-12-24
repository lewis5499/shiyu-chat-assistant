#!/bin/bash
# Must run on macOS after npm run build. Never supply signing secrets to the test build.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'Run on macOS.' >&2; exit 1; }
version=$(node -p "require('./package.json').version")
mode=${1:-adhoc}
flags=(--mac --universal --publish never --config.forceCodeSigning=true)
case "$mode" in
  adhoc)
    flags+=(--config.mac.identity=- --config.mac.notarize=false)
    ;;
  developer-id)
    : "${CSC_LINK:?Missing certificate}" "${CSC_KEY_PASSWORD:?Missing certificate password}"
    : "${APPLE_ID:?Missing account}" "${APPLE_TEAM_ID:?Missing team}" "${APPLE_APP_SPECIFIC_PASSWORD:?Missing notary password}"
    flags+=(--config.mac.notarize=true --config.dmg.sign=true)
    ;;
  *) echo 'Expected adhoc or developer-id' >&2; exit 1 ;;
esac
./node_modules/.bin/electron-builder "${flags[@]}"
apps=(release/mac-universal/*.app)
[[ ${#apps[@]} -eq 1 && -d "${apps[0]}" ]]
app="${apps[0]}"
base="release/ShiYu-$version-universal"
exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
binary="$app/Contents/MacOS/$exe"
# Electron resolves helper apps by the main bundle CFBundleName.
bundle_name=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleName' "$app/Contents/Info.plist")
[[ "$bundle_name" == "$(basename "$app" .app)" ]]
for helper in "Helper" "Helper (GPU)" "Helper (Plugin)" "Helper (Renderer)"; do
  helper_app="$app/Contents/Frameworks/$bundle_name $helper.app"
  [[ -x "$helper_app/Contents/MacOS/$bundle_name $helper" ]]
done
framework="$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework"
for file in "$binary" "$framework"; do
  lipo -archs "$file"
  lipo "$file" -verify_arch x86_64 arm64
done
codesign --verify --deep --strict --verbose=2 "$app"
[[ -f "$app/Contents/Resources/app.asar.unpacked/dist-electron/importWorker.cjs" ]]
for helper_file in wcdb_key_tool_macos.py wcdb_key_tool_windows.py wcdb_legacy_scan.py LICENSE; do
  [[ -f "$app/Contents/Resources/wechat-local/$helper_file" ]]
done
test -s "$base.dmg"
unzip -tq "$base.zip"
if [[ "$mode" == developer-id ]]; then
  codesign -dv --verbose=4 "$app" 2>&1 | grep '^Authority=Developer ID Application:'
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose "$app"
  codesign --verify --strict "$base.dmg"
  notary_log=$(mktemp -d)/shiyu-notary.json
  xcrun notarytool submit "$base.dmg" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" \
    --password "$APPLE_APP_SPECIFIC_PASSWORD" --wait --output-format json > "$notary_log"
  node -e "if (require(process.argv[1]).status !== 'Accepted') throw Error('DMG notarization failed')" "$notary_log"
  xcrun stapler staple "$base.dmg"
  xcrun stapler validate "$base.dmg"
  spctl --assess --type open --context context:primary-signature --verbose "$base.dmg"
else
  codesign -dv --verbose=4 "$app" 2>&1 | grep '^Signature=adhoc'
fi
hdiutil verify "$base.dmg"
node scripts/package-mac.mjs
(cd release && shasum -a 256 -c RELEASE_CHECKSUMS-mac.txt)
