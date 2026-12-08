# Lean: rules move to Lean in steps, and the Spine image builds the rule program

**What changed.** The Lean page, its catalog entry and its map row record three owner decisions of 8 December 2026 for TOKYO-BEANS/spine. All three were made in dialogs in Spine chats. The question and answer of each are written out in full in the spine handoffs named below.
- "Move in steps (Recommended)": the promote-gate and queue rules of Spine core move to Lean as their single source, one per pull request, each behind the existing tests. Node asks the compiled program `spinekernel` through a long-lived child process. The record is in spine `handoff/2026-12-08-lean-rules-move-door.md`. Lean as running code for any other code is not covered.
- "Yes, build it (Recommended)" to "Spine: may the server image build the Lean rule program? …": a build stage `kernel` of spine `infra/Containerfile` compiles `spinekernel` from the same vetted Lean 4.36.0. The runtime image ships only the program (3,777,040 bytes, needs only the C library). The record is in spine `handoff/2026-12-08-lean-kernel-image.md`, asked in chat `mcp:launch:cb15a1b418b0aefa2129611c62f9dd897b73be3035e514b52a7a1b033da0d0d7`.
- "Yes, cover the build (Recommended)" to "Spine: may your acceptance of the Lean 4.36.0 findings also cover the server's image build? …": the 8 December acceptance (both dialogs) now also covers 4.36.0 in that build stage. The question stated that the toolchain runs only in the throwaway build stage, reads only the repository's Lean files, ships nothing, and that the program holds no OpenSSL, zlib or LLVM. Same record and chat.

Files:
- `recipes/lean.md`:
  - The intro now names the two later decisions and their limits.
  - "Where it runs" now reads: Depot CI, Depot sandboxes and the spine image build stage `kernel` only. Never on the laptop or the server host, and the toolchain never ships in the runtime image. Another repository or image needs a new owner yes.
  - A new acceptance line records the widening.
  - "Update": a new version changes `check.sh` and `infra/Containerfile` in one spine pull request, and its image use needs the owner's yes.
- `catalog.json` (`lean`): the purpose, the acceptance scope and the feed note.
- `SKILL.md` map row: "Depot CI, Spine image build stage".
- `compression-manifest.json`: the two changed pages.

**Verification.**
- `npm test` in a Depot sandbox (see the pull request for the output). An earlier run failed on two catalog problems: the feed note was over 200 characters, and the page title had been renamed so the catalog no longer matched it. Both are fixed.
- Independent semantic audit (`recipes/context-compression.md` step 3, reader profile, not the author). The first round found 3 medium items: the dropped "owner reviews a no-result" and "never a machine" in the feed note; a scope that read wider than gate and queue; and an acceptance line that contradicted the new image use. All three are fixed. The acceptance point was put to the owner (decision 3) rather than reworded. The second round found 1 medium item, the dropped "reads only the repository's Lean files", which is fixed.
- AI review of head `3dc65f5` (2 low findings), both acted on: the page now says no rule moves before `lean-core` gates the spine deploy, and says what check parts 4 and 5 compare against once a rule's TypeScript copy is deleted. A third audit round of those two additions found 2 medium items: the moved-rule line had dropped part 4's fixed seed, case count and answer list, and part 5's "1 rule changed"; and a moved rule's tests needed a NEVER-loosen limit. Both are fixed with the auditor's own wording.
- The spine pull request that builds the stage is https://github.com/TOKYO-BEANS/spine/pull/100.

**Dead ends.** Renaming the page title to name the image use broke the catalog's link to the page, so the title was kept.

**Evidence.** The proofs of the image stage are in the spine evidence folder `~/.local/share/spine/evidence/lean-rules-move-2026-12-08/` on the Spine server (`09`, `10` and `11`, each a script and its log). The Lean 4.36.0 vetting records are in `~/.local/share/vetting/lean-4.36.0/`.

**Outstanding.** In spine, before the first rule moves, the CI job `lean-core` must gate the deploy, through Stack Atlas (required check) or the server's auto-deploy config (ops). Recorded in spine `handoff/2026-12-08-lean-kernel-image.md`.

**Release log.** Cookbook merges are checked with `after-merge.sh claude-cookbook claude-cookbook <sha>`.
