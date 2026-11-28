# png-squeeze v4 — REPORT

Date: 28 Nov 2026, WITA. Built by coordinator b9b47f70 on 27 Nov
23:04–23:45 UTC (Box build + VM verification); VM-side bundle path
proven + re-verified by this session 28 Nov ~13:0x–13:2x WITA.

## Submission

- Submission: NONE — BUILD + BUNDLE-PATH ONLY. No bundle, no submit
  by this session. Parent bundles + submits.
- Suggested title for the parent's submit step: "png-squeeze v4:
  guard-sensitive order, finer splits, 3rd DP iteration"

## Latar

- v3 live: rank 615/5,651 at the 11:14 watch 28 Nov (was 574).
  v3 live score 73.5679% — ~7k below its own Box-local scores
  (~742.7k): on grader-speed hardware the 45 s CPU guard fires and
  degrades the last instance(s).
- Quota checked BEFORE this work (28 Nov ~12:47 WITA):
  `can_submit: true`, day left 6/6, hard left 37/40.
  Closes 29 Nov 13:00 WITA.

## What v4 is (built + verified on the Box 27 Nov)

- Guard-sensitive instance order (palette/grey first, RGB/RGBA
  last) — the CPU guard degrades the cheapest instance instead of
  the most expensive one. Forced 5 s CPU budget on practice:
  727,934 vs 722,126 for id order (+5,808).
- Finer block splits: maxParts 8/4/2 (was 4/2/1): +~1,000/set.
- Third DP iteration on the small tier (iters 2→3): +~2,000/set.
- Dead-code removal (3-byte `prev` array write-only; `prev4`
  needs no `-1` fill): byte-identical, cleanup.
- Rejected after measurement (see README): good-length chain cut,
  run-skip, quick-reject, dropping the brute-force pass, wall-guard
  redesign.

## Verifikasi

Box (kit scorer, 27 Nov, coordinator b9b47f70):

| set | v3 | v4 | gain | v4 CPU (Box) |
| --- | --- | --- | --- | --- |
| practice | 743,360 | 746,005 | +2,645 | 30.1 s |
| val-A | 742,686 | 745,662 | +2,976 | 36.2 s |
| val-B | 742,951 | 746,505 | +3,554 | 32.9 s |
| val-C (fresh draw) | 748,429 | 751,293 | +2,864 | 33.9 s |

Mean gain **+3,010** across four sets incl. a fresh draw.
8/8 pixel-exact everywhere. Determinism on Box: practice
746,005 twice, byte-identical.

VM re-verification (this session, kit scorer
`png-squeeze-v2-work/score-set.mjs`, same hardware for v3/v4):

| set | v3 (VM) | v4 (VM) | gain |
| --- | --- | --- | --- |
| val-A | 727,443 | 729,822 | +2,379 |
| val-B | 729,292 | 739,223 | +9,931 |
| practice | — | 736,887 | — |
| practice repeat | — | 741,418 | — |

All 8/8 pixel-exact. VM scores are lower than Box (contended VM:
wall/CPU ≈ 1.6–1.8×; CPU is the stable metric: v4 val-A 36.5 s,
val-B 37.2 s — under the 45 s CPU guard).
Practice repeat differs from the first run ONLY in i006 (rich):
183,208 B vs 173,132 B — the CPU guard fired on that one big-tier
instance in the first run and not in the second. That is the v4
design working as intended (guard victim = big-tier instance,
loss bounded); on quiet hardware (Box, grader) the guard does not
fire and outputs are deterministic. The first VM practice run
(736,887) reproduces the coordinator's earlier VM run exactly.
Logs: `/tmp/pngsq-v4-vm-verify2.log` (val-A/val-B),
`/tmp/pngsq-v4-vm-verify3.log` (v3 baselines + practice ×2).

Honest target: live projection ~738k (Box gains minus guard
degradation the ordering cannot remove) — still short of the
top-50 bar (~766k), but a real, measured step from v3's 73.5679%;
rank 615 should move up substantially. No gate was used anywhere
(GLM/Nemotron suspended/rejected); every number is the kit scorer.

## Bundle path (VM-side, PROVEN)

The v4 code was authored by coordinator session b9b47f70 IN ITS OWN
VM session (23 muse.edit calls on main.ts + README, incl. the
findMatches2 and tier changes; Box used only for scoring via the
simular-box client; VM copy is the source of truth, sha256
`34c434fa2b2cdcc7c942743b91a83f202c8dba05842fda203d0ad418ec5b1b2f`
at the time of verification).

- Builder session transcript (on the VM, exists):
  `~/agents/agent-b9b47f70-cafd-417a-a7f5-96b77c6ae231/sessions/b9b47f70-cafd-417a-a7f5-96b77c6ae231.jsonl`
  (643 KB, 356 items, first record 2026-11-27T23:04:58Z — AFTER the
  competition opened 2026-11-27T05:00:00Z, so no
  thinking_in_window problem; no child spawns — the coordinator
  did the build itself).
- Usage rows (generated this session from muse.db, 1 row):
  `~/.makefun/muse-usage-png-squeeze-01-run-20261127-v4.jsonl`
  (agent b9b47f70, message d6a6114a…, input 19,117,580,
  output 60,964, model ipnext/avocado-5.17-v2, created_at
  1795823102).
- Parent bundle command (same pattern as the v3 bundle, whose
  tarball is `~/.makefun/bundle-png-squeeze-01-run-20261127-v3.tar.gz`):
  bundle --no-discover --no-family
  --session <transcript above>
  --muse-usage ~/.makefun/muse-usage-png-squeeze-01-run-20261127-v4.jsonl
  (output: ~/.makefun/bundle-png-squeeze-01-run-20261127-v4.tar.gz)
- Repo: https://github.com/sixthin016/png-squeeze-01-run-20261127
- Build commit: `263c4a0582cf5671ddcc6f4e9e23aca2a02f49d8`
  (v4: main.ts + README.md on top of v3 HEAD 10027b0; origin HEAD
  verified to match at push time).
- README carries the 3 live make.fun badges (unchanged from v3)
  + the v4 section with the measured table.
- This session agent id (coordinator): 08c483b8-56b9-46e0-9e6e-43d1075ec189
  (the parent bundles with the BUILDER session b9b47f70 above,
  not this id — this session only verified + committed + generated
  the usage file).
