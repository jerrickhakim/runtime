#!/usr/bin/env bash
# Edits a file in a project on the iPhone from the Mac, to watch HMR: pulls it from RepoGo's projects folder, runs
# the edit (a command given the local copy's path as $FILE), shows the diff and copies it back.
#
#   push-file.sh repos/example/large-next-app/src/app/page.tsx \
#     'perl -pi -e "s/const AVAILABILITY = \".*?\";/const AVAILABILITY = \"HMR test\";/" "$FILE"'
#
# The path is under Documents/RepoGo in the app's container. IOS_DEVICECTL_ID picks the phone (the iPhone Air by
# default, as RepoGo's ios-deploy). A copy from outside RepoGo isn't a save RepoGo hears of: Next's watcher finds
# it on its next poll, about a second.
set -euo pipefail

DEVICECTL_ID="${IOS_DEVICECTL_ID:?set IOS_DEVICECTL_ID to the phone's devicectl identifier}"
path="${1:?a path under Documents/RepoGo}"
edit="${2:?an edit command, given \$FILE}"
remote="Documents/RepoGo/$path"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
copy() { xcrun devicectl device copy "$@" --device "$DEVICECTL_ID" --domain-type appDataContainer --domain-identifier app.repogo >/dev/null; }

copy from --source "$remote" --destination "$work/before"
cp "$work/before" "$work/after"
FILE="$work/after" bash -c "$edit"
if diff "$work/before" "$work/after"; then
  echo "The edit changed nothing; not copied" >&2
  exit 1
fi
copy to --source "$work/after" --destination "$remote"
echo "Copied at $(date +%H:%M:%S)"
