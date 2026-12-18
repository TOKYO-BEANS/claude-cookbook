# Codex routing with a weekly primary window

## What changed

The model budget assumed that the primary window always measured a session. A weekly reset more than a day away then failed session validation and left Codex usage unknown. The parser now checks duration, then kind, then the legacy slot name. A weekly primary can stand alone. A session in another slot still counts, and a weekly secondary alone still gives an incomplete reading.

## Verification

A local replay with a weekly primary and available capacity selected Codex for `astra`. The tests use synthetic values for both Codex layouts and the Gemini and Claude cache shapes. They cover spent and nearly spent limits, missing windows, and a separate 99% session in both input orders. The property test checks availability against the generated inputs.

## Outstanding

Durations longer than eight days remain unsupported. The first verification attempt stopped because the required review was unavailable. A fresh passing Spine proof is required before release.

## Dead ends

Treating every absent session as unlimited would allow work on partial readings. Treating every weekly primary as unlimited for the session would ignore a separately reported limit.

## Evidence

See the peer cache replay in `scripts/model-budget.test.mjs`. Release Maintenance records the deployed revision and verification result in the release ledger.

## Review follow-up

Proof 772 landed with a medium finding about a weekly primary accompanied by an unknown limit. The parser now leaves that reading incomplete. The regression covers a renamed window and an unsupported duration in both orders. The low finding about the test dependency is answered by the existing exact pin of fast-check 4.11.0 in both package files. The first merge receipt was verified. The follow-up needs a separate proof and release receipt.
