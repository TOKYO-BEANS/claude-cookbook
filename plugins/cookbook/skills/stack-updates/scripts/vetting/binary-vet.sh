#!/usr/bin/env bash
# Vetting of a new version of a release binary (uv, jj, mise, Trivy, Gitleaks...), before it
# is installed. Usage: binary-vet.sh <name> <new version> "<start command>"
#   e.g. binary-vet.sh jj 0.48.0 "./jj --version"
# Before it: the release files, checked against the release's published checksums, go in
# ~/.local/share/vetting/<name>-<version>/dl/. A binary that carries no package list of its
# own (Rust built without cargo-auditable: jj, mise) needs the tag's lockfile (Cargo.lock,
# go.sum) in .../lock/.
# It unpacks the downloads into copy/ (a symbolic link stops it). Each file is scanned once by
# each scanner, the way release binaries need: Trivy here in rootfs mode (fs mode reads no
# binary); then pinned-sandbox.sh --cmd sends the copy and the lockfiles in lock/ to Spine's
# vetting sandbox (via sandbox-run.mjs --vet), whose pre-run is the one Gitleaks scan and the one
# OSV-Scanner scan (with the Go and Rust binary plugins, so binaries are read), before it starts
# the start command once in the copy. Last, vet-summary.mjs prints what they found. Each binary
# must have packages read from it, or a lockfile in lock/ that OSV read, else the run exits 3.
# Nothing is executed on this PC and the install is not touched.
set -uo pipefail
NAME="${1:-}"; VER="${2:-}"; START="${3:-}"
[ -n "$NAME" ] && [ -n "$VER" ] && [ -n "$START" ] || { echo 'usage: binary-vet.sh <name> <version> "<start command>"'; exit 2; }
# Both end up in a folder path that is cleaned below: plain names only.
for x in "$NAME" "$VER"; do
  [[ "$x" =~ ^[A-Za-z0-9._+-]+$ && "$x" != *..* ]] || { echo "VETTING: stopped, name and version are plain names (letters, digits, . _ + -)"; exit 2; }
done
# Before any `cd`: started by a relative path, the folder of this file is found only from here.
TOOLS="$(cd "$(dirname "$0")" && pwd)"
SHARE="${VETTING_SHARE:-$HOME/.local/share}"
V="$SHARE/vetting/$NAME-$VER"
[ -d "$V/dl" ] && [ -n "$(ls -A "$V/dl")" ] || { echo "VETTING: stopped, no downloads in $V/dl"; exit 2; }
# One run per release at a time: a second run would clear the copy and the reports the
# first is still reading. The lock ends with this process.
exec 9> "$V/.run.lock"
flock -n 9 || { echo "VETTING: stopped, another run is vetting $NAME $VER"; exit 2; }
# What an earlier run of this version left is removed: the scanners read this run only,
# and a scanner that writes no report must not be read from an earlier one.
rm -rf "$V/copy" "$V/sandbox" "$V/stage"
mkdir -p "$V/out" "$V/copy" "$V/lock"
rm -f "$V/out/osv.json" "$V/out/osv.log" "$V/out/gitleaks.json" "$V/out/gitleaks.log" \
  "$V/out/trivy.json" "$V/out/trivy.log" "$V/out/sandbox.log" "$V/out/unpack.log" "$V/out/spine-vet.json"
clean() { printf '%s' "$1" | tr -cd '\40-\176' | cut -c1-160; }
shopt -s dotglob nullglob
for f in "$V/dl"/*; do
  b="$(basename "$f")"
  [ -f "$f" ] && [ ! -L "$f" ] || { echo "VETTING: stopped, dl/ holds $(clean "$b"), which is not a plain file"; exit 1; }
  # Each download unpacks into a new empty stage, is checked there, and only then joins
  # the copy: a later download can neither write through an earlier one's link nor
  # silently replace its files.
  rm -rf "$V/stage"; mkdir -p "$V/stage"; P="$V/stage"
  case "$b" in
    # Checksum and signature files are read by hand before this run, never scanned as code.
    *.sha256|*.sha256sum|*.sha512|*SHA256SUMS*|*SHASUMS*|*checksums.txt|*sums.txt|*.sig|*.asc|*.minisig|*.pem|*.sigstore.json)
      echo "not scanned (checksum or signature): $(clean "$b")"; continue ;;
    *.tar.gz|*.tgz) tar -xzf "$f" -C "$P" --no-same-owner >> "$V/out/unpack.log" 2>&1 ;;
    *.tar.xz|*.txz) tar -xJf "$f" -C "$P" --no-same-owner >> "$V/out/unpack.log" 2>&1 ;;
    *.tar.bz2|*.tbz2) tar -xjf "$f" -C "$P" --no-same-owner >> "$V/out/unpack.log" 2>&1 ;;
    *.tar.zst) tar --zstd -xf "$f" -C "$P" --no-same-owner >> "$V/out/unpack.log" 2>&1 ;;
    *.tar) tar -xf "$f" -C "$P" --no-same-owner >> "$V/out/unpack.log" 2>&1 ;;
    *.zip) unzip -q "$f" -d "$P" >> "$V/out/unpack.log" 2>&1 ;;
    *)
      # A bare binary is copied, runnable by its owner as a release archive would hold it
      # (a download has no exec bit); anything else is a format this script cannot open.
      h="$(head -c 4 "$f" | od -An -tx1 | tr -d ' \n')"
      case "$h" in
        7f454c46|feedface|feedfacf|cefaedfe|cffaedfe|cafebabe|4d5a*) cp "$f" "$P/" && chmod u+x "$P/$b" ;;
        *) echo "VETTING: stopped, $(clean "$b") is not an archive this script opens nor a binary: unpack it by hand into dl/"; exit 1 ;;
      esac ;;
  esac
  code=$?
  [ "$code" -eq 0 ] || { echo "VETTING: stopped, $(clean "$b") did not unpack (exit $code); see $V/out/unpack.log"; exit 1; }
  # A link could make a scanner read outside the copy; a name with a control character
  # could forge a line of the scanners' logs.
  odd="$(find "$P" ! -type f ! -type d | head -1)"
  [ -z "$odd" ] || { echo "VETTING: stopped, the download holds a link or special file ($(clean "${odd#"$P/"}")): look at it by hand"; exit 1; }
  odd="$(find "$P" -name $'*[\x01-\x1f\x7f]*' | head -1)"
  [ -z "$odd" ] || { echo "VETTING: stopped, the download holds a file name with a control character: look at it by hand"; exit 1; }
  same="$(cd "$P" && find . -type f | while IFS= read -r x; do [ -e "$V/copy/$x" ] && { echo "${x#./}"; break; }; done)"
  [ -z "$same" ] || { echo "VETTING: stopped, $(clean "$same") is in two downloads: vet them apart"; exit 1; }
  cp -a "$P/." "$V/copy/" || { echo "VETTING: stopped, $(clean "$b") could not join the copy"; exit 1; }
done
rm -rf "$V/stage"
shopt -u dotglob nullglob
echo "files $(find "$V/copy" -type f | wc -l), $(du -sm "$V/copy" | cut -f1) MB; lockfiles in lock/: $(ls -A "$V/lock" | tr '\n' ' ')"
trivy rootfs --scanners vuln,secret --format json --output "$V/out/trivy.json" "$V/copy" > "$V/out/trivy.log" 2>&1; echo "trivy exit $?"
# The sandbox run: Spine's pre-run scans with Gitleaks and OSV-Scanner, then the binary is started.
bash "$TOOLS/pinned-sandbox.sh" --cmd "$NAME" "$VER" "$START"; sandbox=$?
echo "sandbox exit $sandbox"
node "$TOOLS/vet-summary.mjs" bin "$V"; reports=$?
# Not 0 when the sandbox gave no result, or when a scanner or a binary had no report (3):
# neither is a clean vetting. A scanner's own exit code is shown above and decides nothing.
[ "$sandbox" -eq 0 ] || exit "$sandbox"
exit "$reports"
