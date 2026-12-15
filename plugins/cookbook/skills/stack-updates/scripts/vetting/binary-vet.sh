#!/usr/bin/env bash
# Vetting of a new version of a release binary (uv, jj, mise, Trivy, Gitleaks...), before it
# is installed. Usage: binary-vet.sh <name> <new version> "<start command>"
#   e.g. binary-vet.sh jj 0.48.0 "./jj --version"
# Before it: the release files, checked against the release's published checksums, go in
# ~/.local/share/vetting/<name>-<version>/dl/. A binary that carries no package list of its
# own (Rust built without cargo-auditable: jj, mise) needs the tag's lockfile (Cargo.lock,
# go.sum) in .../lock/.
# It unpacks the downloads into copy/ (a symbolic link stops it) and runs the three scanners
# the way release binaries need: OSV-Scanner with the Go and Rust binary plugins (its plain
# source scan reads no binary: exit 128, no result) and the lockfiles in lock/, Trivy in
# rootfs mode (fs mode reads no binary), Gitleaks on the unpacked copy. Each binary must have
# packages read from it, or a lockfile in lock/ that OSV read, else the run exits 3. Last,
# pinned-sandbox.sh --cmd starts the start command once in the vetting sandbox (Spine primary via sandbox-run.mjs --vet; Depot warm backup), in the copy.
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
mkdir -p "$V/cfg/empty" "$V/out" "$V/copy" "$V/lock"
rm -f "$V/out/osv.json" "$V/out/osv.log" "$V/out/gitleaks.json" "$V/out/gitleaks.log" \
  "$V/out/trivy.json" "$V/out/trivy.log" "$V/out/sandbox.log" "$V/out/unpack.log"
printf '[extend]\nuseDefault = true\n' > "$V/cfg/gitleaks.toml"
: > "$V/cfg/osv.toml"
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
osv-scanner scan source --no-ignore --config "$V/cfg/osv.toml" --x-plugins lockfile,sbom,directory,go/binary,rust/cargoauditable \
  -r "$V/copy" "$V/lock" --format json > "$V/out/osv.json" 2> "$V/out/osv.log"; echo "osv exit $?"
(unset GITLEAKS_CONFIG GITLEAKS_CONFIG_TOML; gitleaks dir "$V/copy" --config "$V/cfg/gitleaks.toml" --gitleaks-ignore-path "$V/cfg/empty" --ignore-gitleaks-allow --report-format json --report-path "$V/out/gitleaks.json" --no-banner --redact) > "$V/out/gitleaks.log" 2>&1; echo "gitleaks exit $?"
trivy rootfs --scanners vuln,secret --format json --output "$V/out/trivy.json" "$V/copy" > "$V/out/trivy.log" 2>&1; echo "trivy exit $?"
node -e '
const fs=require("fs"),path=require("path");const real=p=>{try{return fs.realpathSync(p)}catch(e){return p}};const V=real(process.argv[1]);const O=V+"/out/";
const rd=f=>{try{return JSON.parse(fs.readFileSync(O+f,"utf8"))}catch(e){return null}};
const txt=f=>{try{return fs.readFileSync(O+f,"utf8")}catch(e){return ""}};
let missing=0;const none=n=>{console.log(n+": no report");missing++};
// OSV names each file it read and how many packages it found there, once per plugin.
const read={};for(const m of txt("osv.log").matchAll(/^Scanned (.+) file and found (\d+) packages?/gm)){const p=path.relative(V,real(m[1]));read[p]=Math.max(read[p]||0,Number(m[2]))}
const total=Object.values(read).reduce((a,b)=>a+b,0);
const o=rd("osv.json");const sev={};const hi=[];
for(const r of (o&&o.results)||[])for(const p of r.packages||[])for(const g of p.groups||[]){const s=g.max_severity?Number(g.max_severity):null;const b=s===null?"unknown":s>=9?"critical":s>=7?"high":s>=4?"medium":"low";sev[b]=(sev[b]||0)+1;if(b==="critical"||b==="high"||b==="unknown")hi.push(b+" "+p.package.name+"@"+p.package.version+" "+g.ids.slice(0,2).join(","))}
if(!o||!(total>0)){console.log("OSV: no report (it must say how many packages it read, and read at least one)");missing++}else{console.log("OSV: read",total,"packages;",JSON.stringify(sev));hi.slice(0,12).forEach(l=>console.log("  "+l))}
const g=rd("gitleaks.json");const by={};for(const f of g||[]){const k=f.RuleID+" "+path.relative(V+"/copy",real(String(f.File)));by[k]=(by[k]||0)+1}
if(!Array.isArray(g))none("GITLEAKS");else{console.log("GITLEAKS:",g.length,"findings");Object.entries(by).slice(0,12).forEach(([k,n])=>console.log("  "+n+" "+k.slice(0,150)))}
const t=rd("trivy.json");const ts={};let sec=0;const th=[];const tp={};
for(const r of (t&&t.Results)||[]){tp[r.Target]=(tp[r.Target]||0)+(r.Packages||[]).length;for(const v of r.Vulnerabilities||[]){ts[v.Severity]=(ts[v.Severity]||0)+1;if(v.Severity==="HIGH"||v.Severity==="CRITICAL")th.push(v.Severity+" "+v.PkgName+"@"+v.InstalledVersion+" "+v.VulnerabilityID)}sec+=(r.Secrets||[]).length}
if(!t)none("TRIVY");else{console.log("TRIVY: targets",(t.Results||[]).length,JSON.stringify(ts),"secrets",sec);[...new Set(th)].slice(0,12).forEach(l=>console.log("  "+l))}
// Each executable (ELF, Mach-O, PE) must have had its packages read, by a scanner from the
// file itself or by OSV from a lockfile in lock/; else nothing said what is inside it.
const MAGIC=["7f454c46","feedface","feedfacf","cefaedfe","cffaedfe","cafebabe"];
const exe=[];const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p);else if(e.isFile()){const b=Buffer.alloc(4);const fd=fs.openSync(p,"r");fs.readSync(fd,b,0,4,0);fs.closeSync(fd);const h=b.toString("hex");if(MAGIC.includes(h)||h.startsWith("4d5a"))exe.push(path.relative(V+"/copy",p))}}};
walk(V+"/copy");
const locks=Object.entries(read).filter(([p,n])=>p.startsWith("lock/")&&n>0).map(([p])=>p);
if(!exe.length){console.log("BINARIES: none found in the copy");missing++}
for(const e of exe){const n=read["copy/"+e]||0;const m=tp[e]||0;
  if(n||m)console.log("BINARY "+e+": OSV "+n+", Trivy "+m+" packages");
  else if(locks.length)console.log("BINARY "+e+": no packages in the file; covered by "+locks.join(", ")+" (only if it is the lockfile of this tag)");
  else{console.log("BINARY "+e+": no result (no packages in the file and no lockfile in lock/: put the tag lockfile, Cargo.lock or go.sum, there)");missing++}}
process.exit(missing?3:0);' "$V"
reports=$?
# The sandbox run: what the binary does when it is started.
bash "$TOOLS/pinned-sandbox.sh" --cmd "$NAME" "$VER" "$START"; sandbox=$?
echo "sandbox exit $sandbox"
# Not 0 when the sandbox gave no result, or when a scanner or a binary had no report (3):
# neither is a clean vetting. A scanner's own exit code is shown above and decides nothing.
[ "$sandbox" -eq 0 ] || exit "$sandbox"
exit "$reports"
