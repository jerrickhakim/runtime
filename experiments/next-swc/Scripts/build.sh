#!/bin/bash
set -euo pipefail
export PATH="$HOME/.cargo/bin:$PATH"
package_dir="$(cd "$(dirname "$0")/.." && pwd)"
mode="${1:-all}"
if [[ "$mode" != mac && "$mode" != all ]]; then echo 'usage: build.sh [mac|all]' >&2; exit 1; fi
cd "$package_dir/Native"
if [[ "$(uname -m)" != arm64 ]]; then echo "This prototype requires an Apple Silicon build machine" >&2; exit 1; fi
MACOSX_DEPLOYMENT_TARGET=26.0 cargo build --locked --release
libraries=(-library "$package_dir/Native/target/release/librepogo_next_swc.a" -headers "$package_dir/Native/include")
if [[ "$mode" == all ]]; then
  IPHONEOS_DEPLOYMENT_TARGET=26.0 cargo build --locked --release --target aarch64-apple-ios
  libraries+=(-library "$package_dir/Native/target/aarch64-apple-ios/release/librepogo_next_swc.a" -headers "$package_dir/Native/include")
fi
mkdir -p "$package_dir/Artifacts"
# Only generated artifacts under this package are replaced.
rm -rf "$package_dir/Artifacts/CNextSWC.xcframework"
xcodebuild -create-xcframework "${libraries[@]}" -output "$package_dir/Artifacts/CNextSWC.xcframework"
