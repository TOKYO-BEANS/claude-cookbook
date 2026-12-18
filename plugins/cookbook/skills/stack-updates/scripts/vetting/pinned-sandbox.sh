#!/usr/bin/env bash
# The sandbox step of the vetting: pinned-vet.sh and binary-vet.sh call it. Spine's pre-run in this
# step is the one Gitleaks and OSV-Scanner scan of the vetted files (the scripts run only Trivy
# themselves); its JSON report is kept in <name>-<version>/out/spine-vet.json for them to print.
# Usage: pinned-sandbox.sh <install folder name> <npm package> <new version>
#    or: pinned-sandbox.sh --cmd <name> <new version> "<start command>"
# It sends only the vetted package.json and package-lock.json (plus pre-unpacked node_modules
# when present, so Spine's offline --network none vetting container can execute the binary) and
# sandbox-probe.sh through the Cookbook's sandbox-run.mjs (--vet, Spine rootless vetting sandbox
# only; Depot sandboxes retired on 17 Dec 2026 under owner Stop #1).
# The second form (binary-vet.sh's step) sends the unpacked release in <name>-<version>/copy
# (plus any tag lockfiles from <name>-<version>/lock into .vet-lock/ for Spine's pre-run OSV scan)
# instead and runs the start command in it. The sandbox gets
# none of the org's secrets and is stopped when the command ends. The scanners read the
# code; this shows what it does when it runs. This PC installs with --ignore-scripts,
# so the run is a signal about the package, not a rehearsal of the install here.
# A run that did not start or did not finish is "no result", never a clean one.
# VETTING_SHARE names another share folder than ~/.local/share, VETTING_RUNNER another
# runner than sandbox-run.mjs (the tests use both), and VETTING_BACKEND (optional) must be spine.
set -uo pipefail
MODE=pkg; [ "${1:-}" = "--cmd" ] && { MODE=cmd; shift; }
if [ "$MODE" = cmd ]; then FOLDER="$1"; VER="$2"; START="$3"; else FOLDER="$1"; PKG="$2"; VER="$3"; fi
BACKEND_ARGS=()
if [ -n "${VETTING_BACKEND:-}" ]; then
  case "$VETTING_BACKEND" in
    spine) BACKEND_ARGS=(--backend spine) ;;
    *) echo "SANDBOX: no result (Depot vetting sandbox retired on 17 December 2026; VETTING_BACKEND must be spine)"; exit 2 ;;
  esac
fi
SHARE="${VETTING_SHARE:-$HOME/.local/share}"
V="$SHARE/vetting/$FOLDER-$VER"
TOOLS="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${VETTING_RUNNER:-}" ]; then
  RUNNER="$VETTING_RUNNER"
  case "$RUNNER" in
    *.sh) RUN=(bash "$RUNNER") ;;
    *.mjs|*.js) RUN=(node "$RUNNER") ;;
    *) RUN=("$RUNNER") ;;
  esac
else RUNNER="$TOOLS/../../../cookbook/scripts/sandbox-run.mjs"; RUN=(node "$RUNNER"); fi
if [ "$MODE" = cmd ]; then
  [ -n "${START:-}" ] || { echo "SANDBOX: no result (no start command)"; exit 2; }
  [ -d "$V/copy" ] && [ -n "$(ls -A "$V/copy")" ] || { echo "SANDBOX: no result (nothing unpacked in $V/copy)"; exit 2; }
else
  [ -f "$V/lock/package-lock.json" ] || { echo "SANDBOX: no result (no lockfile in $V/lock)"; exit 2; }
fi
[ -f "$RUNNER" ] || { echo "SANDBOX: no result (no sandbox runner at $RUNNER)"; exit 2; }
# .vet-lock is where the tag lockfiles go, and the probe skips that name at any depth: outside
# code that brings its own, anywhere and in any form (folder, file, link), could pose as one.
# What gets staged: the copy and lock/ (cmd), or lock/node_modules (npm).
if [ "$MODE" = cmd ]; then OWN=("$V/copy" "$V/lock"); else OWN=("$V/lock/node_modules"); fi
# find -H follows a starting folder that is a link, as the cp staging below does.
HAS=""; for d in "${OWN[@]}"; do [ -e "$d" ] && HAS="$HAS$(find -H "$d" -name .vet-lock -print -quit 2>/dev/null)"; done
if [ -n "$HAS" ]; then
  echo "SANDBOX: no result (the code to vet holds .vet-lock: vet it by hand)"; exit 2
fi
SB="$V/sandbox"
rm -rf "$SB"; mkdir -p "$SB" "$V/out"
rm -f "$V/out/spine-vet.json"
EVIDENCE=()
if [ "$MODE" = cmd ]; then
  cp -r "$V/copy/." "$SB/" && cp "$TOOLS/sandbox-probe.sh" "$SB/" || { echo "SANDBOX: no result (the copy could not be staged)"; exit 2; }
  if [ -d "$V/lock" ] && [ -n "$(ls -A "$V/lock" 2>/dev/null)" ]; then
    mkdir -p "$SB/.vet-lock" && cp -r "$V/lock/." "$SB/.vet-lock/" || { echo "SANDBOX: no result (lockfiles could not be staged)"; exit 2; }
    # Tell Spine this .vet-lock/ is ours (the code to vet holding one was refused above): OSV-only evidence.
    EVIDENCE=(--evidence-lock-dir)
  fi
  PROBE=(--cmd true "$START")
else
  cp "$V/lock/package.json" "$V/lock/package-lock.json" "$TOOLS/sandbox-probe.sh" "$SB/" \
    || { echo "SANDBOX: no result (the lockfile could not be staged)"; exit 2; }
  if [ -d "$V/lock/node_modules" ]; then
    cp -a "$V/lock/node_modules" "$SB/node_modules" \
      || { echo "SANDBOX: no result (node_modules could not be staged)"; exit 2; }
  fi
  PROBE=("$PKG")
fi
cd "$V" || exit 1
"${RUN[@]}" ${BACKEND_ARGS[@]+"${BACKEND_ARGS[@]}"} --type small --timeout 900 --vet sandbox ${EVIDENCE[@]+"${EVIDENCE[@]}"} \
  --report "$V/out/spine-vet.json" -- bash sandbox-probe.sh "${PROBE[@]}" > "$V/out/sandbox.log" 2>&1
code=$?
# The probe bounds its own report (about 45 lines at most); past 80 the rest is named, so
# the last lines never drop out of sight unnoticed.
shown=$(tr -cd '\11\12\40-\176' < "$V/out/sandbox.log" | grep -E '^(SANDBOX[ :]|  )' | cut -c1-200)
echo "$shown" | head -80
lines=$(echo "$shown" | wc -l)
[ "$lines" -le 80 ] || echo "SANDBOX: $((lines - 80)) more report lines are in $V/out/sandbox.log"
tail -1 "$V/out/sandbox.log" | tr -cd '\11\12\40-\176' | cut -c1-160
# Only the runner's own last line counts: the lines above it hold text from outside code.
if ! tail -1 "$V/out/sandbox.log" | grep -qE '^SANDBOX-RUN: [a-z0-9]+ stopped;'; then
  echo "SANDBOX: the Spine vetting container may still be running: check rootless docker ps -f label=spine.runner=1"
fi
# A run in which DNS was not watched cannot show which hosts were asked: not a quiet run.
if grep -q "^SANDBOX dns capture failed" "$V/out/sandbox.log"; then
  echo "SANDBOX: no result (DNS was not watched); see $V/out/sandbox.log"
  exit 1
fi
if [ "$code" -ne 0 ] || ! grep -q '^SANDBOX start output' "$V/out/sandbox.log"; then
  echo "SANDBOX: no result (exit $code); see $V/out/sandbox.log"
  exit 1
fi
# Fail closed if no start command executed (start exit none means zero runtime behaviour observed).
if grep -qE '^SANDBOX .*\| start exit none\b' "$V/out/sandbox.log"; then
  echo "SANDBOX: no result (no start command ran); see $V/out/sandbox.log"
  exit 1
fi
# A release binary runs only at its start: a start that failed (wrong path, no exec bit,
# wrong build) showed nothing of what it does. The probe's own header is the first line
# with the exit codes; what the binary printed comes later, cut to one line.
if [ "$MODE" = cmd ]; then
  started=$(grep -m1 -E '^SANDBOX .*\| install exit [0-9]+ \| start exit ' "$V/out/sandbox.log" | sed -E 's/.*\| start exit ([0-9]+).*/\1/')
  [ "$started" = 0 ] || { echo "SANDBOX: no result (the start command exited ${started:-unknown}); see $V/out/sandbox.log"; exit 1; }
fi
