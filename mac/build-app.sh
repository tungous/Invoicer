#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="$ROOT/dist/mac"
APP="$OUT_DIR/Invoicer.app"
CONTENTS="$APP/Contents"
MACOS="$CONTENTS/MacOS"
RES="$CONTENTS/Resources"
APP_RES="$RES/app"

echo "==> Cleaning previous build"
rm -rf "$APP" "$OUT_DIR/Invoicer.dmg"
mkdir -p "$MACOS" "$APP_RES"

echo "==> Compiling Swift desktop shell"
swiftc -O \
  -framework Cocoa \
  -framework PDFKit \
  -framework WebKit \
  "$ROOT/mac/InvoicerApp/main.swift" \
  -o "$MACOS/Invoicer"

cp "$ROOT/mac/InvoicerApp/Info.plist" "$CONTENTS/Info.plist"

if command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1 && [ -f "$ROOT/invoicer-logo.png" ]; then
  ICON_SRC="$OUT_DIR/invoicer-logo-tile.png"
  swift -e '
import Cocoa
let src = URL(fileURLWithPath: CommandLine.arguments[1])
let dst = URL(fileURLWithPath: CommandLine.arguments[2])
if let img = NSImage(contentsOf: src) {
  let size: CGFloat = 1024
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
  )!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSColor(srgbRed: 24/255, green: 24/255, blue: 27/255, alpha: 1).setFill()
  NSBezierPath(rect: NSRect(x: 0, y: 0, width: size, height: size)).fill()
  let pad: CGFloat = 128
  img.draw(in: NSRect(x: pad, y: pad, width: size - pad * 2, height: size - pad * 2))
  NSGraphicsContext.restoreGraphicsState()
  try? rep.representation(using: .png, properties: [:])?.write(to: dst)
}
' "$ROOT/invoicer-logo.png" "$ICON_SRC" || cp "$ROOT/invoicer-logo.png" "$ICON_SRC"
  ICONSET="$OUT_DIR/Invoicer.iconset"
  rm -rf "$ICONSET"
  mkdir -p "$ICONSET"
  sips -s format png -z 16 16     "$ICON_SRC" --out "$ICONSET/icon_16x16.png" >/dev/null
  sips -s format png -z 32 32     "$ICON_SRC" --out "$ICONSET/icon_16x16@2x.png" >/dev/null
  sips -s format png -z 32 32     "$ICON_SRC" --out "$ICONSET/icon_32x32.png" >/dev/null
  sips -s format png -z 64 64     "$ICON_SRC" --out "$ICONSET/icon_32x32@2x.png" >/dev/null
  sips -s format png -z 128 128   "$ICON_SRC" --out "$ICONSET/icon_128x128.png" >/dev/null
  sips -s format png -z 256 256   "$ICON_SRC" --out "$ICONSET/icon_128x128@2x.png" >/dev/null
  sips -s format png -z 256 256   "$ICON_SRC" --out "$ICONSET/icon_256x256.png" >/dev/null
  sips -s format png -z 512 512   "$ICON_SRC" --out "$ICONSET/icon_256x256@2x.png" >/dev/null
  sips -s format png -z 512 512   "$ICON_SRC" --out "$ICONSET/icon_512x512.png" >/dev/null
  sips -s format png -z 1024 1024 "$ICON_SRC" --out "$ICONSET/icon_512x512@2x.png" >/dev/null
  iconutil -c icns "$ICONSET" -o "$RES/AppIcon.icns" || true
  rm -rf "$ICONSET" "$ICON_SRC"
fi

echo "==> Bundling desktop server"
"$ROOT/node_modules/.bin/esbuild" "$ROOT/src/cli/desktop.ts" \
  --bundle \
  --platform=node \
  --format=esm \
  --packages=external \
  --outfile="$APP_RES/desktop.mjs"

cp "$ROOT/package.json" "$ROOT/package-lock.json" "$ROOT/tung-logo-256px-black.png" "$ROOT/invoicer-logo.png" "$APP_RES/"

echo "==> Copying production dependencies into app bundle"
cp -R "$ROOT/node_modules" "$APP_RES/node_modules"
(cd "$APP_RES" && npm prune --omit=dev --loglevel=error)

if [ -n "${NODE_BINARY:-}" ] && [ -x "$NODE_BINARY" ]; then
  mkdir -p "$RES/runtime"
  cp "$NODE_BINARY" "$RES/runtime/node"
  chmod 755 "$RES/runtime/node"
fi

echo "==> Ad-hoc signing Invoicer.app"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"

echo "==> Packaging Invoicer-macOS.zip"
ditto -c -k --keepParent "$APP" "$OUT_DIR/Invoicer-macOS.zip"

echo "Done: $APP"
echo "ZIP:  $OUT_DIR/Invoicer-macOS.zip"
