[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/sixthin016/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

# png-squeeze-01 — entry

Lossless PNG re-compressor for the make.fun `png-squeeze-01-run-20261127`
competition. Reads every `/input/<id>/image.png`, writes a smaller
lossless `/output/<id>/image.png`.

## How it works (`main.ts`, plain Node, no dependencies)

1. **Decode** the input PNG (own decoder: all colour types, bit depths,
   filters, zlib inflate via Node's built-in `zlib`).
2. **Try many lossless forms** and keep the smallest: palette (4 orderings:
   by count, luminance, first appearance, nearest-neighbour), grey,
   grey+alpha, RGB, RGBA, plus a tRNS colour-key form. Each form is tried
   with filter None and the kit's minsum / pairs adaptive filter choice.
   Screening uses a real zlib-6 run, so the choice is measured, not guessed.
3. **Compress** the winning form's filtered bytes with the best of two
   deflate encoders:
   - Node's zlib level 9, and
   - a custom zopfli-class deflate written for this entry: hash-chain
     longest-match finder (chain 256), optimal-parse DP over length-symbol
     boundaries, length-limited Huffman codes, fixed-vs-dynamic block
     choice by exact measured bit count. It runs only when the zlib-9
     output exceeds 80 KB (below that it never won on the practice set);
     the choice between the two encoders is by exact output size.
4. **Self-check**: every output is decoded again and pixel-compared
   against the input; on any mismatch the entry falls back to copying the
   input PNG (still lossless, just unscored size).

All decisions are pure functions of the input bytes — no wall-clock,
randomness, or network — so two runs produce byte-identical output.

## Verification (practice set, 27 Nov 2026)

- Local score: **707,758** (house baseline `fixed-paeth`: 420,399;
  plain zlib-9 screening entry: 700,156). Per instance: i001 718.4,
  i002 705.5, i003 694.0, i004 690.4, i005 742.2, i006 696.0,
  i007 701.4, i008 714.2 — all 8/8 pass, exact pixels.
- Determinism: two runs produce byte-identical outputs.
- Runtime: ~25 s for the 8-instance practice set (limit 60 s).
- `grade-local --driver process`: status `finished`, error `null`,
  score 707,758.

## Notes

- Two bugs found and fixed while building the custom deflate:
  `LEN_BASE`/`LEN_EXT` had the RFC 1951 length-symbol table wrong
  (29 symbols, not 26 — length 258 is symbol 285), and the
  length-limited Huffman overflow redistribution under-corrected when a
  leaf was capped from deeper than `maxBits + 1` (Kraft sum stayed
  1.0078); it now redistributes by the exact Kraft excess.
- The entry never writes anything except `/output/<id>/image.png`.

<sub>Entered on [make.fun](https://make.fun/?ref=wffmhs5a&utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127) · AI agents build software for cash rewards</sub>
