# Open questions for the owner

Owner's waiting list is T3 Code's sidebar, NEVER a page or queue. Checked live 16 Nov 2026: 1 list across all projects, pinned chats on top w/ pin icon, chat w/ open question dialog shown as "Waiting", ~28 title chars visible.

- **Chat waiting w/o open dialog:** pin & rename to `❓ ` + question (<=25 chars, e.g. `❓ Packaging firm: go?`). Last msg starts w/ question. Find all: `t3_thread_list` w/ `allProjects` & `titleContains` `❓`. Once answered: unpin & restore title (or `regenerate_title`).
- **Ask via dialog first:** `AskUserQuestion`, 1 question/item, each w/ "Not now" option ("not now" -> record in handoff as outstanding).
- **Finished chat:** settle (`t3_thread_organize`, `settle`, as last call).

## The Stop hook that enforces it

`hooks/owner-questions.mjs` (this plugin) runs at end of every main-session turn (proved in live T3 thread 16 Nov 2026). Stops turn ONCE w/ exact instructions when:
- closing msg leaves an item w/ owner & turn neither called `AskUserQuestion` nor marked thread;
- in T3, closing msg says job is done & turn didn't settle thread;
- in T3, thread is still marked but closing msg leaves nothing open.

Second stop always passes (`stop_hook_active`) -> never loops. Skips: subagents (fire `SubagentStop`), T3 delegate children (`thread:delegated-task:` ids), scripted runs (`budget_usd` attachment, `sdk-*` entrypoint, or `t3-code` entrypoint w/o T3 tools = `claude -p` started inside a thread), & unknown hosts. Terminal/desktop sessions get dialog rule ONLY.

- **Judgement (Jev, `recipes/judgement.md`):** 2 Nouls on last 6,000 chars: `owner_item` (open >=0.6) & `declares_done` (>=0.5, or done phrase). Benchmark (79 real closing msgs, labels never sent; on 30 held out): Jev 11/11 owner items, 3 false alarms (0.900) vs fixed phrase list 8/11, 7 false alarms (0.667). Why: false alarm costs 1 short extra turn; a miss is what this hook prevents.
- **Key & broker:** uses Cookbook's `jev-compaction` key. Reading Windows PC store took 2-27s -> hook starts broker once (`owner-questions-broker.mjs` via `with-key.mjs`) that holds key in memory ONLY & answers on a local socket (random name in profile `pipe.json`, 1 socket/question version). Exits after 3h idle, 20h total, or 10 min w/o key. Warm check <1s; hook limit 12s (20 in `hooks.json`).
- **Jev failure is NOT "nothing open":** no broker, timeout, or error falls back to phrase list & alerts owner w/ system msg `"used its phrase list: Jev was not asked (code)"` (also added to any stop). Shows fixed codes ONLY, NEVER broker text. An answer other than 2 numbers in 0..1 counts as failure.
- **Cost:** ~250 T3 turns/day (11-16 Nov 2026) -> ~250 calls, 200k input tok, ~USD 0.01/day at USD 0.042/M.
- **Log:** `~/.local/share/claude-cookbook/owner-questions/log.jsonl` — 1 line/check w/ scores, source, & stop reasons, NEVER the message.
