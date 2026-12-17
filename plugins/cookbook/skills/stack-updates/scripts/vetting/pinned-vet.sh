#!/usr/bin/env bash
# Vetting of a new version of a pinned npm copy (~/.local/share/<folder>), before it is
# installed. Usage: pinned-vet.sh <install folder name> <npm package> <new version>
# It resolves a lockfile in an empty folder from the install folder's own package.json
# (same overrides, the new version) and unpacks it without running any script. Nothing is
# executed on this PC and the install is not touched. It stops when the lockfile or the unpack
# fails. Each file is scanned once by each scanner: Trivy here, then pinned-sandbox.sh sends the
# lockfile and the unpacked packages to Spine's vetting sandbox (via sandbox-run.mjs --vet), whose
# pre-run is the one Gitleaks and OSV-Scanner scan, before it runs the package once. Last,
# vet-summary.mjs prints what the three scanners found.
set -uo pipefail
FOLDER="$1"; PKG="$2"; VER="$3"
# Before any `cd`: started by a relative path, the folder of this file is found only from here.
TOOLS="$(cd "$(dirname "$0")" && pwd)"
SHARE="${VETTING_SHARE:-$HOME/.local/share}"
V="$SHARE/vetting/$FOLDER-$VER"
[ -f "$SHARE/$FOLDER/package.json" ] || { echo "no package.json in $SHARE/$FOLDER"; exit 2; }
mkdir -p "$V/lock" "$V/out"
node -e '
const fs=require("fs");const [src,dst,pkg,ver]=process.argv.slice(1);
const p=JSON.parse(fs.readFileSync(src,"utf8"));
const where=p.dependencies&&pkg in p.dependencies?"dependencies":p.devDependencies&&pkg in p.devDependencies?"devDependencies":null;
if(!where){console.log("the package is not in the install folder package.json");process.exit(2)}
console.log("was",pkg+"@"+p[where][pkg],"| overrides",JSON.stringify(p.overrides||{}));
p[where][pkg]=ver;fs.writeFileSync(dst,JSON.stringify(p,null,2)+"\n");' "$SHARE/$FOLDER/package.json" "$V/lock/package.json" "$PKG" "$VER" || exit 2
cd "$V/lock" || exit 1
# What an earlier run of this version left is removed: the scanners read this run only,
# and a scanner that writes no report must not be read from an earlier one.
rm -rf "$V/lock/node_modules" "$V/copy/packages"
rm -f "$V/lock/package-lock.json"
rm -f "$V/out/osv.json" "$V/out/osv.log" "$V/out/gitleaks.json" "$V/out/gitleaks.log" \
  "$V/out/trivy.json" "$V/out/trivy.log" "$V/out/sandbox.log" "$V/out/spine-vet.json"
npm install --package-lock-only --ignore-scripts --no-audit --no-fund > "$V/out/lock.log" 2>&1; code=$?
echo "lockfile exit $code"
[ "$code" -eq 0 ] || { echo "VETTING: stopped, no lockfile was resolved; see $V/out/lock.log"; exit 1; }
node -e '
const l=require("./package-lock.json");const p=Object.entries(l.packages).filter(([k])=>k);
const pkg=process.argv[1];const main=l.packages["node_modules/"+pkg];
console.log("resolved",pkg+"@"+(main&&main.version),"| packages",p.length,"| with install script:",p.filter(([,v])=>v.hasInstallScript).map(([k])=>k.replace(/^.*node_modules\//,"")).join(", ")||"none");
console.log("without integrity:",p.filter(([,v])=>!v.integrity&&!v.link).length);' "$PKG"
npm ci --ignore-scripts --no-audit --no-fund > "$V/out/ci.log" 2>&1; code=$?
echo "unpack exit $code"
if [ "$code" -ne 0 ] || [ ! -d node_modules ]; then
  echo "VETTING: stopped, the packages did not unpack; see $V/out/ci.log"; exit 1
fi
echo "files $(find node_modules -type f | wc -l), $(du -sm node_modules | cut -f1) MB"
trivy fs --scanners vuln,secret --format json --output "$V/out/trivy.json" "$V/lock" > "$V/out/trivy.log" 2>&1; echo "trivy exit $?"
# The sandbox run: Spine's pre-run scans with Gitleaks and OSV-Scanner, then the package is
# installed with scripts on and started.
bash "$TOOLS/pinned-sandbox.sh" "$FOLDER" "$PKG" "$VER"; sandbox=$?
echo "sandbox exit $sandbox"
node "$TOOLS/vet-summary.mjs" pkg "$V"; reports=$?
# Not 0 when the sandbox gave no result, or when a scanner wrote no report (3): neither is
# a clean vetting. A scanner's own exit code is shown above and decides nothing here, since
# it is also not 0 when the scanner found something to read.
[ "$sandbox" -eq 0 ] || exit "$sandbox"
exit "$reports"
