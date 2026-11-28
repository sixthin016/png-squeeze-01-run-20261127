[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# png-squeeze-01-run-20261127 — v8

## v8: v5 minus the expensive big tier (resubmit after the v4 rejection)

v4 was REJECTED on `run_deterministic`: its CPU/wall guards read the
clock, so the same input could take the guarded path on one grader run
and the unguarded path on the next. v5 fixed that by construction (no
clock reads anywhere) and was verified byte-identical over 2 runs, but
was never submitted — it missed its own thresholds and its val CPU
(54–57 s) sits right at the grader's 60 s wall. v8 is v5 with exactly
one change: the big tier (raw > 2 MB) goes back to iters 1 / maxParts 2
(v4's values). The second parse iteration buys ~63 practice points but
costs +4.9 s CPU on practice and far more on the bigger val instances;
the ~63 points change nothing against the ~50k gap to top-50, while
the CPU saving moves the hidden-set wall comfortably inside 60 s.
Scores are measured in V8-REPORT.md (kit scorer, 3 sets, 8/8
pixel-exact, 2× byte-identical on practice).

## v5: the determinism fix (v4 was REJECTED on run_deterministic)

v4's live dev run was rejected in round 4 on exactly one check:
`run_deterministic`. Its CPU/wall guards (45 s CPU, 52 s wall) read the
clock, so the same input could take the guarded path on one grader run
and the unguarded path on the next — live i003 scored 674.0 points
against 710.7 local. v5 removes every clock read from the decision path
(no `Date.now`, no `performance.now`, no `process.cpuUsage` anywhere in
the file), and every effort decision is a deterministic function of the
input (raw size, colour type). Two runs of the same input produce
byte-identical outputs: verified on the practice set, all 8 instances
identical SHA-256 (see V5-REPORT.md). On top of the fix, v5 is also
faster in score than v4 on every measured set, at the same CPU:

| set | v4 | **v5** | gain | v5 CPU (VM) |
| --- | --- | --- | --- | --- |
| practice | 746,005 | **754,942** | +8,937 | 48.0 s |
| val-A | 745,662 | **749,867** | +4,205 | 56.6 s |
| val-B | 746,505 | **759,610** | +13,105 | 53.8 s |

v4 numbers are the Box runs (quiet hardware, guards never fired);
v5 numbers are this VM (kit scorer, 8/8 pixel-exact everywhere). v4's
unguarded VM CPU on practice is ~48.0 s (sum of single-instance runs),
so v5 buys its +8,937 points at the same CPU. The gain generalises:
all three sets improve, including the two drawn validation sets.

### What changed

1. **No clocks, no guards.** All of `process.cpuUsage`, `Date.now`,
   the 45 s CPU guard, the 52 s wall guard, and every branch that read
   them are deleted — in `deflateBest`, in `squeeze`, and in the main
   loop (which now runs in id order instead of v4's guard-sensitive
   order; with no guards there is nothing left to protect). The tiers
   are pure functions of the filtered data's size.
2. **Wider 4-byte hash table (2^16 → 2^20 buckets).** Fewer hash
   collisions share the chain budget, so the walk reaches more true
   candidates: a small free gain on every instance, slightly cheaper.
3. **Match frontier MAXREC 4 → 8.** The record truncation almost never
   bit, but the extra slots are free and help a little on rich data.
4. **Big tier (raw > 2 MB): iters 1 → 2, maxParts 2 → 4 (chain stays
   128).** The second optimal-parse iteration with re-estimated entropy
   costs is where the rich/alpha gain lives (practice i003 +20.6 pts,
   i006 +17.9, i007 +15.3, i002 +13.2). Chain 256 was measured too but
   costs +6 s/set for only +16 points over chain 128, so it stays 128.
5. **Brute-force filters only for adaptive screen winners.** When the
   screen winner used a fixed filter, the brute-force raw lost by the
   zlib-6 check on every measured instance (and on palette forms by
   the z2 check too), so skipping it saves ~3 s/set for 0 bytes. When
   the winner is adaptive (`minsum`/`pairs`), brute still runs and
   still wins where it matters (grey i004 +4,205 B, alpha i003 +266 B).
6. **No palette forms for grey images.** A palette is 1 byte/px like
   grey but pays a PLTE chunk, and it never won on any measured grey
   instance (practice + val-A + val-B); skipping its 8 screen
   candidates saves ~1 s/set for 0 bytes.
7. Small tier (1024/3/8) and mid tier (256/1/4) are unchanged: the
   small tier's deep chain is load-bearing on flat data (chain 512
   loses 33 points on i001 alone).

### Honest assessment — what v5 does NOT do

v5 does **not** reach the top-50 bar (~804.7k) or the 761k threshold
set for this build, and its VM CPU (48–57 s) is above the 40 s budget
in the build brief. The remaining gap to top 1 is the deflate on big
rich/alpha instances: real (compiled) zopfli reaches ~45.6 KB on
i002's filtered data where v5's JavaScript z2 reaches ~49.7 KB, and
the top-1 entry reaches ~40.8 KB — the extra ~5 KB is better filters,
which no cheap filter search we tried could recover (beam search over
filter choices: −40 B for +2 s/instance). Closing that gap needs
C-speed match finding (chain 8192, many parse iterations) that does
not fit in 60 s of JavaScript. What v5 does deliver is a valid,
deterministic entry that beats v4 everywhere and is no longer
rejectable on `run_deterministic`.

### Timeout risk — read this before submitting

v5 has no guards, so a slow grader is its main risk: on this
contended VM the practice wall time is ~82 s (CPU 48 s × ~1.7
contention). `grade-local` with `--driver process` times out on this
VM for exactly that reason (execution 1: "the wall budget ran out").
v4's live run shows the grader is not a fast machine either (its wall
guard fired). If the grader's wall/CPU ratio is near this VM's, v5
risks the 60 s wall; if the grader is closer to the Box's speed,
v5 completes in ~35 s of wall. The 40 s CPU budget in the build brief
was not met (48.0 s practice, 53.8–56.6 s val) — that miss is
reported plainly in V5-REPORT.md, with the per-instance numbers and
everything that was tried to close it.

### Measured and REJECTED in the v5 experiments (do not re-try without new evidence)

- **Beam search over filter choices (K=2):** keeps 2 partial filter
  sequences, each weighed by the same per-row level-4 deflate cost as
  brute force. On i002 it gains 40 B for +2.2 s CPU per instance —
  the greedy choice is already near-optimal under this cost model,
  and the model itself (sum of independent row deflates) does not
  reflect the true full-stream cost. Bad trade.
- **Match skipping inside long matches:** once a ≥32 (or ≥16) match
  is found, skip the chain walk for the positions inside it. Saves
  ~2–3 s/instance but costs −14 points on i004 and −13 on i002 —
  the DP genuinely uses matches that start inside long matches.
  Bad trade.
- **Second 8-byte hash chain:** a short walk over positions sharing
  8 bytes, to reach the long far matches that the 4-byte chain finds
  only with a deep walk. Gains only ~+2 points/instance for +0.5–1.6 s
  — the chain-1024 gain is not mostly long far matches. Bad trade.
- **Smaller deflate window (32768 → 8192/4096):** saves ~0.5–0.9 s
  but costs −24 points on i004 and −13 on i002 — far matches
  (distance > 8 KB) are very valuable on screenshots. Bad trade.
- **4-byte-at-a-time match comparison:** assembling 32-bit words in
  `matchLen` instead of comparing byte by byte. No reliable saving
  (i004 +0.3 s, i002 −0.5 s) — V8 already optimises the byte loop.
  Reverted.
- **Screen at zlib level 1:** picks a different winner on 4 of 8
  practice instances (i002 would lose 1,551 B by picking `pairs`
  over filter 0). The level-1 ranking is unreliable; the screen stays
  at level 6. A level-1 shortlist was also rejected: the level-6
  winner is level-1 rank #5–#6 on flat/rich instances.
- **Segment re-parse removal:** reusing the first parse's tokens per
  block segment instead of re-parsing with entropy costs costs
  −13.9 points on i004 for −0.9 s (at iters ≥ 2). At iters = 1 the
  re-parse is provably identical, so it is already skipped there.
- **Chain 512 on the small tier:** −62 points/set for −3.9 s (flat
  i001 alone −32.8). The small tier's deep chain is load-bearing.
- **Chain 256/512 on the big tier:** +16/+27 points over chain 128
  for +6/+11 s/set. Kept out: the second parse iteration (chain 128,
  iters 2) captures most of the gain for +4.9 s/set instead.
- **Good-length chain cut (v4b, re-confirmed):** cutting the chain
  after a long match is found still loses more points than the seconds
  it saves. Not re-tried in code; the v4 measurement stands.

## v4 (kept below for history)

v4's three measured wins over v3 (Box, kit scorer, 8/8 exact):
guard-sensitive instance order, finer block splits (maxParts 8/4/2),
third DP iteration on the small tier — mean gain +3,010/set
(practice 746,005, val-A 745,662, val-B 746,505). Its live dev run was
REJECTED on `run_deterministic` (the one check v5 fixes); all intake
and transcript checks passed.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001..i008/image.png> \
MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

Pure Node built-ins, no network, no clock, no randomness. One zlib
stream per IDAT, only IHDR / PLTE / tRNS / IDAT / IEND chunks, bit depth
8, non-interlaced. Repo ≤ 1 MiB.
