---
name: lab-run
description:
  Run a desktop project (e.g. large-next-app) on a physical iPhone in Runtime Lab (apps/lab) and record the timings.
  Use when asked to run, test or benchmark a project on the iPhone with the lab, not in RepoGo.
---

# Run a project on the iPhone in Runtime Lab

All commands from the repo root. Never copy `secrets/`, `.env` or `environment.json`; `stage` already leaves env and credential files out.

## 1. Pick the phone

```sh
xcrun devicectl list devices
```

- iPhone Air: `<device-id>` (iOS 27)
- iPhone 14 Pro: `<device-id>` (iOS 26)

## 2. Find the app folder

The folder with `package.json`. large-next-app: `~/Desktop/apps/large-next-app.com/code` (not its parent).

## 3. Write a check

A run with no check is "unverified". Use text the page always shows, e.g. its title:

```sh
echo '[{"selector":"title","text":"large-next-app"}]' > apps/lab/.runs/<name>-checks.json
```

## 4. Stage

```sh
git rev-parse --short HEAD && git status --short     # record for the log
node apps/lab/scripts/lab.mjs stage <app folder> --install --checks apps/lab/.runs/<name>-checks.json
```

- `--install` when the project has no `node_modules`; `--dependencies` to copy installed ones.
- `--directory <path>` for a monorepo member.
- It prints the case folder: `apps/lab/.runs/<case>`.

## 5. Install Lab if needed

Install from this tree when the phone's Lab is missing or old (an old one logs `Starting Next.js in [object Object]` or `crossOriginIsolated: false`):

```sh
bash apps/lab/scripts/install.sh <device ID>
```

## 6. Run

Phone unlocked, Lab in front. Run in the background; it takes up to 11 minutes (a ~300 MB copy first).

```sh
node apps/lab/scripts/lab.mjs run apps/lab/.runs/<case> --device <device ID> > /tmp/lab-<name>.log 2>&1
tail -5 /tmp/lab-<name>.log      # "status": "passed" | "failed", and the result folder
```

## 7. Read the result

```sh
python3 - <<'EOF'
import json; r=json.load(open('apps/lab/.runs/<case>/runs/<run>/report.json'))
print(r['status'], 'iOS', r['os'], r.get('error'))
for p in r['phases']: print(p['phase'], p['status'], round(p['loadMS']), 'ms')
for e in r['events']:
    t=str(e.get('text',''))
    if 'next-prepared' in t or 'GET / ' in t: print(t[:160])
EOF
```

- `cold` = fresh start through the check; `warm` = reload.
- `next-prepared` = Next ready; `GET / 200 in …` = first page compiled.
- Screenshots: `apps/lab/.runs/<case>/runs/<run>/artifacts/`.

## 8. If it fails

| Sign | Cause | Fix |
|---|---|---|
| `Script timed out`, `Starting Next.js in [object Object]` | Old Lab build | Step 5 |
| "The file … doesn't exist" on the phone while unpacking | Phone out of storage | Delete Runtime Lab on the phone, then step 5 and 6 |
| `Run folder already exists` | Reused run | Run again (new run ID) or restage |
| `Staged files changed` | Case edited after staging | Stage again |

To stop a stuck run: `pkill -f "lab.mjs run apps/lab/.runs/<case>"`.

## 9. Record it

Every run goes in `benchmarks/LOG.md` (AGENTS.md, "Benchmarks"):

- A row in the top table and a section below it.
- Raw numbers in `benchmarks/<date>_<time>_lab-<name>.json`.
- Record: commit (+`wt` if dirty), phone, iOS version, Lab harness hash, cold/warm, number of runs, and that Chrome/Safari were skipped if they were.
- Different harness hashes on two phones means the runs aren't strictly comparable; say so.
