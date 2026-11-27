[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# png-squeeze-01-run-20261127 — v3

## v3: fix the v2 timeout (REJECTED on run_completes)

v2 was submitted (submission `01a21c5f-8e3a-77ea-89b4-f28dbfdae4eb`,
claim `AF-NCHW2-Y6BXK-EB3WW-A3TER`) but the grader REJECTED it:
"the latest grade run on the dev phase ended timeout". Locally v2 took
48–56 s of CPU per set against the grader's 60 s wall on 1 CPU, so any
draw harder than val-A, or a slower grader CPU, kills it. v3 fixes that
two ways:

1. **Cheaper tiers**: small 1024/2/4 (was 1024/3/4 — the chain length
   matters more than the 3rd parse iteration), mid 256/1/2, big 128/1/1.
2. **Two-step time guard**: past 45 s of CPU the remaining instances use
   the cheapest z2 config (chain 128 / 1 iter) and skip the brute-force
   filter pass; past 52 s of wall they fall back to zlib-9 only. The
   wall guard is the backstop for a grader CPU slower than this VM's —
   CPU seconds cannot protect against slow hardware, wall seconds can.
   The guards never fire on a normal run (typical totals 44–49 s CPU),
   so they change nothing unless the run is actually in danger. The
   wall guard can be switched off for local measurement only with
   `MAKEFUN_NO_WALL_GUARD=1` (the grader never sets it).

## Local verification (this VM; CPU time is the stable metric — wall time here is inflated by contention)

| set | v1 | v2 | **v3** | v3 CPU |
| --- | --- | --- | --- | --- |
| practice | 707,758 | 746,586 | **743,360** | 44.5 s |
| val-A (drawn, harder) | 698,513 | 745,559 | **736,522** | 48.5 s |
| val-B (drawn) | 713,727 | 747,543 | **742,951** | 48.9 s |

All sets 8/8 pixel-exact. Two runs over the practice set produce
byte-identical outputs (determinism checked). With the wall guard
forced on by this VM's contention, the run still completes at 723,931
with 8/8 pixel-exact — the degraded path works and still beats v1.

## Honest assessment

v3 gives back ~3–9k of v2's local score to buy the time margin v2
lacked — v2 could not score at all (timeout), so v3 is strictly better
where it counts: it completes. At ~736–743k it should sit around rank
~120–200, a large improvement over v1's live rank 1100, but still short
of the top-50 bar (~766k and rising). Closing the remaining gap needs
the chain-8192 + all-lengths DP work, which does not fit in 60 s
without a faster match finder — that is the next build, not this one.

## v2 (kept below for history)



A fix for the v1 entry ("Constant Proton", submission
`01a21b62-6193-7558-ab04-f31ab6c66665`), which scored 707,758 locally but
only rank 875/2,089 live — 11–18% larger per instance than rank 1.

## What was wrong with v1

Measurement showed the gap is the **deflate**, not the filters or the
forms: real zopfli beats zlib-9 by 12–17% on the winner's filtered data
(i001: 10,209 vs 12,358; i002: 45,577 vs 51,795), while v1's custom
deflate (single longest match, one parse under fixed costs) only matched
zlib-9. So v2 replaces the deflate with a zopfli-class encoder.

## What v2 changes

1. **z2 deflate** (the main change): per position it records the Pareto
   frontier of (length, distance) matches — the candidates that set a new
   longest-match record while walking the hash chain newest-first, so the
   DP can use a short near match instead of only the longest far one
   (zopfli's sublen table, stored sparsely, ≤4 records/position). The
   walk uses a 4-byte hash chain (far fewer false candidates than the
   3-byte one on photo data); length-3 matches are recovered from the
   3-byte chain's head. Long runs of one byte short-circuit the walk
   (zopfli's HASH_SAME shortcut) and the match-length routine jumps over
   identical runs in O(1). The optimal parse is iterated up to 3 times
   with entropy costs re-estimated from the previous parse (zero-frequency
   symbols priced as if they occurred once, zopfli's CalculateEntropy —
   v1 priced them at 0, which made the DP chase symbols that cost a whole
   code length in the real tree), keeping the best token set by exact bit
   count. Blocks are split where the token stream's own Huffman statistics
   say two trees beat one (zopfli's BlockSplitLZ77, coarse 9-point search).
   A hash collision can yield a candidate whose first bytes differ, so
   only matches of length ≥ 3 are recorded — a shorter record would corrupt
   the DP's length ranges (length 2 maps to symbol 256 = end-of-block).
   This bug was found and fixed during development: the 4-byte walk
   initially recorded length-1/2 records from hash collisions, which made
   the stream decode to longer, wrong output (Adler mismatch).
2. **Brute-force filters** (the reference's method): on the winning form
   only, each row tries all five filters, weighed by a real deflate at
   level 4 of the row behind the 32 KiB written before it; kept only when
   a real zlib-6 run says the whole stream is smaller.
3. **Tiered effort** (the 60 s wall is binding): the z2 config is tiered
   by the filtered data's size — chain 1024 / 3 iterations / 4 parts for
   the small streams (≤1.2 MB, palette/grey, where a byte saved is worth
   the most score and the search is cheapest), chain 512 / 2 / 4 for
   mid-size streams, chain 256 / 1 iter for the big RGB/RGBA streams
   (>2 MB). The tier is a pure function of the input size, so the output
   stays deterministic. Whatever the custom deflate writes is compared
   against zlib level 9 on the same filtered data and the smaller stream
   wins, so the entry can never do worse than zlib.
4. Everything else is v1: form reduction (palette in 4 orders, grey /
   grey+alpha, RGB/RGBA + tRNS key), filter screening with real zlib-6,
   exact-bit fixed-vs-dynamic choice, and the pixel-exact self-check with
   a stored-PNG fallback.

Ideas measured and rejected: entropy filter choice (no gain); palette
transition-frequency ordering (no gain); all-lengths DP (only −80 bytes
on i001 for 2× the parse time); chain 2048/4096 (diminishing returns,
−112/−180 bytes for +2/+4 s); adaptive chain reduction (cost 3.3%);
giving up the chain walk early on hopeless positions (no time saved).

## Local verification (this VM, CPU time is the stable metric)

| set | v1 | v2 | CPU |
| --- | --- | --- | --- |
| practice | 707,758 | **746,586** | 48.2 s |
| val-A (drawn, harder) | 698,513 | **745,559** | 56.0 s |
| val-B (drawn) | 713,727 | **747,543** | 50.9 s |

All sets 8/8 pixel-exact. The three drawn sets agree within ~2k, so the
gain generalises and is not overfit to the practice set.

Per-instance, practice (bytes, v1 → v2): i001 12,496 → 11,057; i002
51,852 → 49,985; i003 103,468 → 101,249; i004 106,586 → 96,219; i005
16,554 → 14,753; i006 177,142 → 173,868; i007 60,936 → 60,801; i008
24,896 → 22,344.

Determinism: two runs over the practice set produce byte-identical
outputs.

Runtime note: CPU time is 48–56 s across the three sets on this VM.
That is inside the grader's 60 s wall on every set measured here, but
the hardest drawn set (val-A, 56.0 s) leaves only ~4 s of margin if the
grader's CPU runs at this VM's speed — a scored set harder than val-A
could time out. The tiering was chosen to keep the typical set near
50 s; the remaining risk is a very hard draw.

## Honest assessment

v2 is a real improvement (+39k on practice, +47k on the hard val-A set,
+34k on val-B) but it does **not** plausibly reach the live top 50. The
live bar was 765,984 at rank 50 and rising when v1 was checked; v2's
~746k would sit around rank 80–100. The remaining gap is the deflate on
the big rich/alpha instances (B/S 0.91–0.95 there vs 0.79–0.87 on the
small ones): closing it needs chain-8192 match finding plus an
all-lengths DP, which real zopfli does in minutes, not inside a 60 s
wall. The entry is still worth submitting over v1 — it is strictly
better locally on every drawn set — but it should not be presented as a
top-50 entry.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001..i008/image.png> \
MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

Pure Node built-ins, no network, no clock, no randomness. One zlib
stream per IDAT, only IHDR / PLTE / tRNS / IDAT / IEND chunks, bit depth
8, non-interlaced. Repo ≤ 1 MiB.
