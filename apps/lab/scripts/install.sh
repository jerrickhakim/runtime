#!/usr/bin/env bash
set -euo pipefail
LAB_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE_ID="${1:?Usage: install.sh <physical iPhone UDID>}"
cd "$LAB_ROOT"
# Your Apple team for signing: DEVELOPMENT_TEAM in the environment, or in apps/lab/local.env (git-ignored).
[ -f local.env ] && . ./local.env
export DEVELOPMENT_TEAM="${DEVELOPMENT_TEAM:?Set DEVELOPMENT_TEAM to your Apple team ID, or put DEVELOPMENT_TEAM=<id> in apps/lab/local.env}"
mkdir -p Generated/Payload
LAB_HARNESS_HASH="$(python3 - <<'HASH'
from pathlib import Path
import hashlib, subprocess
root=Path.cwd()
repo=root.parent.parent
files=[root/'project.yml',root/'scripts/install.sh',repo/'Package.swift']
files+=list((root/'Sources').rglob('*.swift'))+list((repo/'experiments/next-swc/Sources').rglob('*.swift'))+list((repo/'NativeTools/Sources').rglob('*.swift'))+[repo/'experiments/next-swc/Native/src/lib.rs']
files+=list((repo/'Sources/NodeFS').rglob('*.swift'))+list((repo/'Sources/WebRuntime').glob('*.swift'))
h=hashlib.sha256(subprocess.check_output(['xcodebuild','-version']))
for file in sorted(files):
 h.update(str(file.relative_to(repo)).encode());h.update(b'\0');h.update(file.read_bytes());h.update(b'\0')
print(h.hexdigest())
HASH
)"
xcodegen generate --spec project.yml
xcodebuild -project RuntimeLab.xcodeproj -scheme RuntimeLab -configuration Release \
  -destination "id=$DEVICE_ID" -derivedDataPath .build -allowProvisioningUpdates "RUNTIME_LAB_HARNESS_HASH=$LAB_HARNESS_HASH" build
xcrun devicectl device install app --device "$DEVICE_ID" .build/Build/Products/Release-iphoneos/RuntimeLab.app
