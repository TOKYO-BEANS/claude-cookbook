# Owner-questions Stop hook: internals

How the hook in [owner-questions](owner-questions.md) judges a closing message, holds its key, fails, costs & logs.

- **Judgement (Jev, `recipes/judgement.md`):** 2 Nouls on last 6,000 chars: `owner_item` (open >=0.6) & `declares_done` (>=0.5, or done phrase). Benchmark (79 real closing msgs, labels never sent; on 30 held out): Jev 11/11 owner items, 3 false alarms (0.900) vs fixed phrase list 8/11, 7 false alarms (0.667). Why: false alarm costs 1 short extra turn; a miss is what this hook prevents.
- **Key & broker:** uses Cookbook's `jev-compaction` key. Reading Windows PC store took 2-27s -> hook starts broker once (`owner-questions-broker.mjs` via `with-key.mjs`) that holds key in memory ONLY & answers on a local socket (random name in profile `pipe.json`, 1 socket/question version). Exits after 3h idle, 20h total, or 10 min w/o key. Warm check <1s; hook limit 12s (20 in `hooks.json`).
- **Jev failure is NOT "nothing open":** no broker, timeout, or error falls back to phrase list & alerts owner w/ system msg `"used its phrase list: Jev was not asked (code)"` (also added to any stop). Shows fixed codes ONLY, NEVER broker text. An answer other than 2 numbers in 0..1 counts as failure.
- **Cost:** ~250 T3 turns/day (11-16 Nov 2026) -> ~250 calls, 200k input tok, ~USD 0.01/day at USD 0.042/M.
- **Log:** `~/.local/share/claude-cookbook/owner-questions/log.jsonl` — 1 line/check w/ scores, source, & stop reasons, NEVER the message.
