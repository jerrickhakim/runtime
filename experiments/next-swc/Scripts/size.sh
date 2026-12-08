#!/bin/bash
set -euo pipefail
package_dir="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$package_dir/.build/size"
cat > "$package_dir/.build/size/probe.c" <<'SRC'
#include "NextSWC.h"
int main(void) {
#ifdef WITH_COMPILER
  const uint8_t source[] = "export const n = 1;";
  const uint8_t options[] = "{}";
  char *result = next_swc_transform(source, sizeof(source)-1, options, sizeof(options)-1);
  next_swc_free(result);
#endif
  return 0;
}
SRC
sdk_path="$(xcrun --sdk iphoneos --show-sdk-path)"
xcrun --sdk iphoneos clang -target arm64-apple-ios26.0 -isysroot "$sdk_path" -Os -Wl,-dead_strip -I "$package_dir/Native/include/CNextSWC" "$package_dir/.build/size/probe.c" -o "$package_dir/.build/size/empty"
xcrun --sdk iphoneos clang -target arm64-apple-ios26.0 -isysroot "$sdk_path" -Os -Wl,-dead_strip -DWITH_COMPILER -I "$package_dir/Native/include/CNextSWC" "$package_dir/.build/size/probe.c" "$package_dir/Native/target/aarch64-apple-ios/release/librepogo_next_swc.a" -lc++ -liconv -framework CoreFoundation -o "$package_dir/.build/size/compiler"
xcrun strip -x "$package_dir/.build/size/empty" "$package_dir/.build/size/compiler"
wc -c "$package_dir/.build/size/empty" "$package_dir/.build/size/compiler"
