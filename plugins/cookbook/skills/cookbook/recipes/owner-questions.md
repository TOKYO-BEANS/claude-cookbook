# Open questions for the owner

Owner's waiting list is T3 Code's sidebar, NEVER a page or queue. Checked live 16 Nov 2026: 1 list across all projects, pinned chats on top w/ pin icon, chat w/ open question dialog shown as "Waiting", ~28 title chars visible.

- **Ask via dialog first:** every question, yes, or choice -> `AskUserQuestion`, 1 question/item, each w/ "Not now" option ("not now" -> record in handoff as outstanding). NEVER in prose (`say "skip"`, "want me to…?").
- **Answered -> recorded in repo:** question as asked, owner's own answer, date, chat id & title -> owning repo's handoff entry in full words, same job's PR (no PR of its own -> [decision-records](decision-records.md)). Artifact or memory NEVER sole record (why: Gemini & Codex never open artifacts & cannot rely on Claude memory). `owner-answers` hook stops a settle once when an answer may be unrecorded.
- **Chat waiting on owner action** (sign in, vault item, approve on a site; NEVER a choice): pin & rename to `❓ ` + action (<=25 chars, e.g. `❓ Org token in vault`). Last msg starts w/ action. Find all: `t3_thread_list` w/ `allProjects` & `titleContains` `❓`. Once done: unpin & restore title (or `regenerate_title`).
- **Nothing for owner, job not done:** do next step now, or leave a wait running that wakes this chat (background cmd, watched PR, delegate, scheduled wake). Another chat owns rest -> send it there & settle. Unsettled chat w/ nothing running = "needs the owner" in sidebar (weekly lessons 7 Dec 2026: 2 chats stopped idle after "nothing waits on you").
- **Finished chat:** settle (`t3_thread_organize`, `settle`, as last call).

## The Stop hook that enforces it

`hooks/owner-questions.mjs` (this plugin) runs at end of every main-session turn (proved in live T3 thread 16 Nov 2026). Stops turn ONCE w/ exact instructions when:
- closing msg leaves an item w/ owner & turn neither called `AskUserQuestion` nor marked thread;
- in T3, closing msg says job is done & turn didn't settle thread;
- in T3, thread is still marked but closing msg leaves nothing open;
- in T3, thread is marked, closing msg leaves an owner item open (Jev, as case 1) AND puts a choice in prose, & turn didn't call `AskUserQuestion`. Choice = `CHOICE_PHRASES` in `owner-questions-lib.mjs`, ALWAYS the phrase list even when Jev answers (e.g. `say "…"`, "do you want", "want me to", "should I", "if you'd rather", "your call", a bullet starting `**"word"**`). Weekly lessons 7 Dec 2026: 1 job asked 4 choices in prose on a marked chat; backtest of week's 7 marked turns w/ open item & no dialog: 5 choices found, 2 owner-action waits passed.

Stop msgs name exact next step: case 1 says pin only for an owner action, & if nothing waits on owner: do next step, leave a wait running, or settle; case 2 (not done) says do next step or leave a wait running; case 3 says unpin & restore title, or start closing msg w/ the owner action still awaited.

Second stop always passes (`stop_hook_active`) -> never loops. Skips: subagents (fire `SubagentStop`), T3 delegate children (`thread:delegated-task:` ids), scripted runs (`budget_usd` attachment, `sdk-*` entrypoint, or `t3-code` entrypoint w/o T3 tools = `claude -p` started inside a thread), & unknown hosts. Terminal/desktop sessions get dialog rule ONLY.

- **Judgement (Jev, `recipes/judgement.md`):** 2 Nouls on last 6,000 chars: `owner_item` (open >=0.6) & `declares_done` (>=0.5, or done phrase). Benchmark (79 real closing msgs, labels never sent; on 30 held out): Jev 11/11 owner items, 3 false alarms (0.900) vs fixed phrase list 8/11, 7 false alarms (0.667). Why: false alarm costs 1 short extra turn; a miss is what this hook prevents.
- **Key & broker:** uses Cookbook's `jev-compaction` key. Reading Windows PC store took 2-27s -> hook starts broker once (`owner-questions-broker.mjs` via `with-key.mjs`) that holds key in memory ONLY & answers on a local socket (random name in profile `pipe.json`, 1 socket/question version). Exits after 3h idle, 20h total, or 10 min w/o key. Warm check <1s; hook limit 12s (20 in `hooks.json`).
- **Jev failure is NOT "nothing open":** no broker, timeout, or error falls back to phrase list & alerts owner w/ system msg `"used its phrase list: Jev was not asked (code)"` (also added to any stop). Shows fixed codes ONLY, NEVER broker text. An answer other than 2 numbers in 0..1 counts as failure.
- **Cost:** ~250 T3 turns/day (11-16 Nov 2026) -> ~250 calls, 200k input tok, ~USD 0.01/day at USD 0.042/M.
- **Log:** `~/.local/share/claude-cookbook/owner-questions/log.jsonl` — 1 line/check w/ scores, source, & stop reasons, NEVER the message.
