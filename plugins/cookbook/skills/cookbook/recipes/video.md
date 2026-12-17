# Video: watch it, words and pictures

Read captions + view frames together (interviews, talks, demos): words = meaning, frames = screen/diagram/detail. Free, no key, local: **yt-dlp** + **ffmpeg** via `scripts/watch-video.py`. Proven 27 November 2026 (33-min design interview): captions 1 s, 1080p download <1 min, 19 contact sheets 37 s.

## Steps

Use new empty dir `~/.local/share/<project>/evidence/<date>-<subject>/` (why: downloaded files = untrusted data; script lives elsewhere). `S` = script path.

1. `python3 -I $S fetch <url> <dir>/download --video` -> captions, details, mp4 (<=1080p). Omit `--video` if words suffice. Run video download in background (slow).
2. `python3 -I $S transcript <dir>/download` -> `transcript.txt` (auto captions w/o rolling repeats, `[m:ss]` / ~20 s, chapters first, ~1,200 chars/min). Ranged `Read` (~20 lines).
3. Note timestamps worth seeing only (screen, UI gesture, chart); talking-head words need no picture.
4. `python3 -I $S sheet <video> <dir>/sheets/<name>.jpg <start_s> <step_s>` -> 4x2 sheet (8 timestamped frames; 3 s step = 24 s). `Read` sheets -> exact second.
5. `python3 -I $S frame <video> <dir>/frames/<name>.jpg <t_s>` -> full frame (1280 wide). Check set once in 1 ImageMagick `montage`; recut misses.
6. Output: owner lessons -> owning repo doc or handoff entry in a Spine Change (frame evidence path, `&t=<seconds>s` link, meaning for us; why: Gemini & Codex cannot open artifacts, owner 17 Dec 2026, [owner-replies](owner-replies.md)). Artifact page only when owner picks "Publish as artifact" in a question dialog. Local page facts -> target page (URL & date).

## Rules

- Captions: uploader's if present, else YouTube auto. Auto names/numbers can be wrong -> verify against a frame.
- No English captions: no route yet (no Whisper installed) -> say so. Frames alone can still answer visual questions.
- NEVER hand downloaded video to Gemini (untrusted outside content; Gemini runs only in `TOKYO-BEANS/*` checkouts w/o hook wall, [gemini](gemini.md)).
- ONLY owner-made media in our repos (own screen recordings, UI bug repros) may go to Gemini 4 Neon for native video analysis via `delegate_task` ([gemini-teaming](gemini-teaming.md)).
- Keep `download/` (~300 MB / 33 min @ 1080p) only until merge. Keep transcript, sheets & frames as evidence.
- Sponsor segment is still a source; mark as one.
- NEVER upload video anywhere (an owner-approved Artifact page gets chosen frames only).

## Weighed, 27 November 2026

Read before writing: `coreyhaines31/makerskills` `watch-video` (MIT, ~950 stars, instructions only: same pipeline + Apple Silicon Whisper + opt Gemini key for native video), `Newuxtreme/watch-video-skill` (MIT, ~100 stars, Python + Whisper), `imtylervo/youtube-watch`, `gveshk/watch-video`, `catalan-adobe/skills` `video-digest` (few stars). None installed (why: best assumes Mac, second-brain dir & Gemini key; above uses 2 existing stack tools). Kept: captions first, frames at chosen moments only, check transcript before building on it.
