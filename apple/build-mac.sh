#!/bin/zsh
# Builds a release copy of the Mac app into apple/build. Debug symbols are stripped, so no local paths end up inside.
#   SIGN="Developer ID Application: …" ./apple/build-mac.sh    without SIGN the app is signed for this Mac only
set -e
cd "$(dirname "$0")/.."
npm run build
cd apple
xcodebuild -quiet -project GominiStudio.xcodeproj -scheme "GOMINI Studio" -configuration Release \
  -destination 'generic/platform=macOS' -derivedDataPath build/derived \
  CODE_SIGNING_ALLOWED=NO DEPLOYMENT_POSTPROCESSING=YES STRIP_INSTALLED_PRODUCT=YES
APP="build/GOMINI Studio.app"
rm -rf "$APP"
ditto "build/derived/Build/Products/Release/GOMINI Studio.app" "$APP"
strip -S -x "$APP/Contents/MacOS/GOMINI Studio"
if LC_ALL=C grep -rqa "$HOME/" "$APP"; then echo "error: a local path is still inside the app"; exit 1; fi
if [ -n "$SIGN" ]; then
  codesign --force --options runtime --timestamp --entitlements GominiStudio.entitlements --sign "$SIGN" "$APP"
else
  codesign --force --sign - "$APP"
fi
codesign --verify --strict "$APP"
echo "Ready: apple/$APP"
