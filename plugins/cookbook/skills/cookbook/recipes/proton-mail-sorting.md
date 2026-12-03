# Proton mail sorting (folders per account and sender)

Owner's Proton mail: `Folders/<address>/<sender>` (owner, 20 & 22 November 2026: folder/address, Gmail & Microsoft 365 work forward in, sub-folder/sender "same sender-ish", rules first, Jev only when rules cannot place).

- **Address folders:** Proton Sieve filter (To/Cc/Bcc) files each Proton address (sent copies too) -> `Folders/<address>`. New address gets same folder & filter. Inbox stays empty.
- **Forwarded:** Gmail & Microsoft 365 forward to Bridge account's address; owner configures (Gmail: Settings->Forwarding, code in Proton; Outlook: Settings->Mail->Forwarding, keep copy). No Proton filter -> sorter files them. Blocked work forwarding (`550 5.7.520`): only tenant admin can change.
- **Sorter:** `scripts/proton-sort.py` beside `proton-mail.py` in `~/.local/bin`; `proton-sort.timer` runs every 10 min (`scripts/proton-sort/`). Reads Inbox & `Folders/<account>`. Account order: Gmail `X-Forwarded-For` -> To/Cc -> `Delivered-To` -> current folder. Moves read mail to sender sub-folder (created if missing); own addresses stay. Unread waits in `Folders/<account>` (why: Proton shows no sub-folder unread on parent; owner, 23 Nov 2026).
- **Sender groups** (folder `Name (address)` for address or domain):
  - Rules: company = exact domain without subdomains (`mail.amazon.dk` -> `amazon.dk`); free-mail or colleague on account's own domain = that address. Without key, rules decide alone.
  - Look-alikes (`amazon.com`, `danskebank.io`, same name on another address) NEVER join by rule -> Jev (`jev-1.14.0`, key `jev-compaction`).
  - Jev input: sender name + address & candidates' names + 3 addresses each (NEVER subject or text).
  - Jev Choice (<=12 candidates + "none of these"): kept ONLY if `> max(0.6, 1/n + 0.25)` AND `"is this address an imitation?"` `< 0.5` (22 November 2026: own domains 0.04–0.13, phishing look-alikes 0.97–0.99).
  - <=25 Jev calls/run (excess or failed call waits for next run). Outage (timeout, no connection, 5xx, 401, 403, 429) stops Jev for run; malformed reply or other 4xx leaves only that sender waiting.
- **Config:** `~/.config/proton-mail/config.json` `"sort": {"accounts": [...], "own": [...]}` (why: addresses stay out of public repo). `{"address": ..., "also": ["alias@..."]}` matches forwarding alias.
- **State:** `~/.local/share/proton-sort/state.json` (sender -> group; group keeps senders), `log.jsonl` (Jev picks & scores), `moves.jsonl` (run moves by Message-ID & Jev joins). Regroup: edit `senders` line & move folder's mail by hand.
- **Show & undo** ([agent-changes](agent-changes.md)): moving runs print run id. `proton-sort.py changes [--run ID]` lists moves (from, to, count) & Jev joins. `proton-sort.py undo [--run ID] [--dry-run]` (via `with-key.mjs proton-bridge`) moves mail back if still where run put it & keeps it there in later runs, and gives Jev-joined senders own groups unless human-edited since. Created folders stay; nothing deleted. State-dir lock serializes sort & undo. Earlier runs' mail of split senders stays in Jev folder (undo prints count).
- **Manual run:** `node ~/.local/bin/with-key.mjs proton-bridge PROTON_BRIDGE_PASSWORD node ~/.local/bin/with-key.mjs jev-compaction TYPESAFE_API_KEY python3 -I ~/.local/bin/proton-sort.py sort --dry-run --verbose` (omit `--dry-run` to move).
- **After change:** merge, copy script & 2 units, `systemctl --user daemon-reload`, 1 manual run, `systemctl --user list-timers proton-sort.timer`.
