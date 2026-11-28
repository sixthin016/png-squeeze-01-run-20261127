// png-squeeze: squeeze 1280x720 screenshots into the smallest lossless PNG.
//
// v5: v4 was REJECTED in round 4 on exactly one check — run_deterministic.
// Its CPU/wall guards (45 s CPU, 52 s wall) read the clock, so the same
// input could take the guarded path on one grader run and the unguarded
// path on the next (live: i003 674.0 points vs 710.7 local). v5 removes
// every clock read from the decision path: no Date.now, no
// performance.now, no process.cpuUsage anywhere. All effort is a
// deterministic function of the input (raw size, colour type), so two
// runs of the same input produce byte-identical outputs on any machine.
// The wall-clock risk this removes is replaced by a strict CPU diet:
// the unguarded total stays near v4's guarded total, far inside the
// 60 s wall on grader hardware (see the budget note in deflateBest).
//
// v8: v5 was never submitted (it missed its own thresholds: practice
// 754,942 < 761,005, CPU 48.0 s > 40 s). v8 is v5 with exactly one
// change: the big tier (raw > 2 MB) goes back to iters 1 / maxParts 2.
// The second parse iteration buys ~63 practice points but costs +4.9 s
// CPU on practice and far more on the bigger val instances — on the
// grader's 60 s wall that is the timeout risk v5 itself flagged, and
// v5's own val CPU (54–57 s) sits right at the edge. The ~63 points
// change nothing against the ~50k gap to top-50; the CPU saving moves
// the hidden-set wall comfortably inside 60 s. No clock reads are
// reintroduced: v8 stays a pure function of the input, deterministic
// by construction. See V8-REPORT.md for the measured table.
//
// v5 measured changes over v4 (kit scorer, practice / val-A / val-B —
// see V5-REPORT.md for the full table):
//   1. No clocks, no guards (the determinism fix above).
//   2. Wider 4-byte hash table (2^16 -> 2^20 buckets): fewer hash
//      collisions share the chain budget, so the walk reaches more true
//      candidates; a small free gain everywhere, slightly cheaper.
//   3. Match frontier MAXREC 4 -> 8: the record truncation almost never
//      bit, but the extra slots are free and help a little on rich data.
//   4. Big tier (raw > 2 MB): iters 1 -> 2, maxParts 2 -> 4 (chain stays
//      128). The second optimal-parse iteration with re-estimated entropy
//      costs is where the rich/alpha gain lives; chain 256 was measured
//      too but costs twice the CPU for little extra on most instances.
//   5. Brute-force filters run only when the screen winner used an
//      adaptive filter choice ('minsum'/'pairs'): on every measured
//      instance whose winner was a fixed filter, brute force lost by the
//      zlib-6 check anyway, so skipping it saves ~3 s/set for 0 bytes.
//   6. Palette forms are not screened for grey images: a palette is
//      1 byte/px like grey but pays a PLTE chunk, and it never won on
//      any measured grey instance (practice + val-A + val-B).
//   Small tier (1024/3/8) and mid tier (256/1/4) are unchanged: the
//   small tier's deep chain is load-bearing on flat data (chain 512
//   loses 33 points on i001 alone).
//   Measured and REJECTED in the v5 experiments (see V5-REPORT.md):
//   beam search over filter choices; match skipping inside long
//   matches; a second 8-byte hash chain; smaller deflate window;
//   4-byte-at-a-time match comparison; screen at zlib level 1;
//   segment re-parse removal; chain 512 on the small tier.
//
// v2 ("Constant Proton" fix): the v1 entry scored 707,758 locally but only
// rank 875/2,089 live — 11-18% larger per instance than rank 1. Measurement
// showed the gap is the deflate, not the filters or the forms: real zopfli
// beats zlib-9 by 12-17% on the winner's filtered data, while v1's custom
// deflate (single longest match, one parse) only matched zlib-9. So v2
// replaces the deflate with a zopfli-class encoder that records the
// Pareto frontier of (length, distance) matches per position, iterates the
// optimal parse under re-estimated entropy costs, and splits blocks where
// the token stream's own statistics say two Huffman trees beat one. It
// also adds the reference's per-row brute-force filter choice on the
// winning form. Everything else is v1: form reduction, filter screening,
// the exact-bit fixed-vs-dynamic choice, and the pixel-exact self-check.
//
// v4: three measured wins over v3 (Box, kit scorer, 8/8 exact):
//   1. Instances run in guard-sensitive order (palette/grey first,
//      RGB/RGBA last): on a slow grader the 45 s CPU guard degrades the
//      last instance(s), and big-raw instances lose ~nothing from the
//      guarded config while small-raw ones lose ~46 pts. Forced 5 s CPU
//      budget on practice: 727,934 vs 722,126 for id order (+5,808).
//   2. Finer block splits: maxParts 8/4/2 (was 4/2/1): +~1,000/set.
//   3. Third DP iteration on the small tier (iters 2->3): +~2,000/set.
//   Mean gain +3,058/set (practice 746,005, val-A 745,662, val-B
//   746,505). Rejected after measurement: good-length chain cut,
//   run-skip, quick-reject, dropping the brute-force pass (worth
//   +3,372/set — keep), redesigning the wall guard (see README).
//   Guards unchanged (CPU 45 s, wall 52 s): v4's unguarded CPU is ~10%
//   above v3's, so the CPU guard still fires on grader-speed hardware
//   — the ordering is what makes that cheap.
//
// v3: v2 was submitted (01a21c5f-8e3a-77ea-89b4-f28dbfdae4eb) but REJECTED
// on run_completes — the grader's dev run ended timeout. Locally v2 took
// 48-56 s of CPU per set, too close to the grader's 60 s wall on 1 CPU.
// v3 runs cheaper z2 tiers (small 1024/2/4, mid 256/1/2, big 128/1/1) and
// adds a two-step time guard: past 45 s of CPU the remaining instances
// use the cheapest z2 config, and past 52 s of wall they fall back to
// zlib-9. (v5 removes both guards; see the v5 note at the top.)
//
// One program, one run over the whole set: it reads /input/<id>/image.png for
// i001..i008 and writes /output/<id>/image.png for each, creating the output
// directories itself. Pure Node built-ins, no installs, no network, no
// randomness: the same input always produces the same bytes on any
// machine — v5 reads no clock anywhere, so there is no guarded path
// that could differ between runs.
//
// How it wins, in order of impact:
//   1. Form reduction: palette (<=256 colours), grey / grey+alpha, RGB with a
//      tRNS key, or RGBA, whichever is smallest; palette order tried by count,
//      luminance, first appearance and nearest-neighbour.
//   2. Filter screening: every fixed filter (None/Sub/Up/Paeth) plus the
//      minimum-sum and fewest-pairs adaptive choices, weighed by a real zlib
//      run at level 6, the smallest kept.
//   3. Brute-force filters on the winning form: each row tries all five
//      filters, weighed by a real deflate at level 4 of the row behind the
//      32 KiB written before it; kept only when a real zlib-6 run says the
//      whole stream is smaller.
//   4. A zopfli-class deflate of its own (see the deflate section): hash
//      chains over a 4-byte hash, the Pareto frontier of matches per
//      position, iterated optimal parsing with entropy costs, block
//      splitting, exact-bit fixed-vs-dynamic choice. Whatever it writes is
//      compared against zlib level 9 on the same filtered data and the smaller
//      stream wins, so the entry can never do worse than zlib.
//   5. Self-check: every output PNG is decoded again and compared pixel for
//      pixel with the input; a mismatch falls back to a stored copy.
//
// Written from the PNG specification and the competition's published rules
// (make.fun png-squeeze-01-run-20261127): bit depth 8, non-interlaced, only
// IHDR / PLTE / tRNS / IDAT / IEND chunks, one zlib stream in IDAT.

import { inflateSync, deflateSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const WIDTH = 1280;
const HEIGHT = 720;

// v5: NO CLOCK READS. v4's CPU/wall guards are gone entirely — there is
// no cpuUsage, Date.now or performance.now call left in this file, and no
// branch anywhere depends on time. Every effort decision (tiers in
// deflateBest, the brute-force gate in squeeze, the instance order in the
// main loop) is a pure function of the input bytes. Two runs of the same
// input therefore produce byte-identical outputs on any machine, which is
// what run_deterministic checks. The price of removing the guards is
// discipline, not speed: the tiers below are sized so the unguarded total
// stays near v4's guarded total (see deflateBest), and the brute-force
// gate plus the palette skip pay for the big tier's second parse
// iteration. Nothing in this file reads files outside /input and /output,
// uses the network, or uses unseeded randomness.

// ---------------------------------------------------------------------------
// CRC-32 (PNG) and Adler-32 (zlib).
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(bytes, start, end) {
  let c = -1;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; ) {
    const end = Math.min(bytes.length, i + 5552);
    for (; i < end; i++) {
      a += bytes[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// ---------------------------------------------------------------------------
// PNG writing: signature + chunks with length, type and CRC.
// ---------------------------------------------------------------------------

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function pngOf(chunks) {
  let size = SIGNATURE.length;
  for (let i = 0; i < chunks.length; i++) size += 12 + chunks[i][1].length;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  let at = SIGNATURE.length;
  for (let i = 0; i < chunks.length; i++) {
    const type = chunks[i][0];
    const data = chunks[i][1];
    view.setUint32(at, data.length);
    out[at + 4] = type.charCodeAt(0);
    out[at + 5] = type.charCodeAt(1);
    out[at + 6] = type.charCodeAt(2);
    out[at + 7] = type.charCodeAt(3);
    out.set(data, at + 8);
    view.setUint32(at + 8 + data.length, crc32(out, at + 4, at + 8 + data.length));
    at += 12 + data.length;
  }
  return out;
}

function ihdrOf(width, height, colourType) {
  const d = new Uint8Array(13);
  const v = new DataView(d.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  d[8] = 8;
  d[9] = colourType;
  return d;
}

// ---------------------------------------------------------------------------
// PNG reading: the PNGs the contest accepts, decoded to RGBA.
// ---------------------------------------------------------------------------

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = p > a ? p - a : a - p;
  const pb = p > b ? p - b : b - p;
  const pc = p > c ? p - c : c - p;
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

// Decode a PNG (Uint8Array) to { ok, width, height, rgba } or { ok:false, why }.
function decodePng(bytes) {
  const fail = (why) => ({ ok: false, why });
  if (!(bytes instanceof Uint8Array)) return fail('not bytes');
  if (bytes.length < 8) return fail('too short');
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIGNATURE[i]) return fail('bad signature');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  let header = null;
  let palette = null;
  let trns = null;
  const idat = [];
  let idatDone = false;
  let ended = false;
  while (at < bytes.length) {
    if (ended) return fail('bytes after IEND');
    if (at + 12 > bytes.length) return fail('chunk cut short');
    const len = view.getUint32(at);
    if (len > 0x7fffffff || at + 12 + len > bytes.length) return fail('chunk overruns file');
    const t0 = bytes[at + 4];
    const t1 = bytes[at + 5];
    const t2 = bytes[at + 6];
    const t3 = bytes[at + 7];
    const type = String.fromCharCode(t0, t1, t2, t3);
    if (type !== 'IHDR' && type !== 'PLTE' && type !== 'tRNS' && type !== 'IDAT' && type !== 'IEND') {
      return fail('chunk ' + type + ' not read');
    }
    if (crc32(bytes, at + 4, at + 8 + len) !== view.getUint32(at + 8 + len)) return fail(type + ' CRC');
    const data = bytes.subarray(at + 8, at + 8 + len);
    at += 12 + len;
    if (header === null && type !== 'IHDR') return fail('first chunk is not IHDR');
    if (type !== 'IDAT' && idat.length > 0) idatDone = true;
    if (type === 'IHDR') {
      if (header !== null) return fail('IHDR twice');
      if (len !== 13) return fail('IHDR not 13 bytes');
      const dv = new DataView(data.buffer, data.byteOffset, 13);
      header = { width: dv.getUint32(0), height: dv.getUint32(4), depth: data[8], colourType: data[9] };
      if (header.depth !== 8) return fail('bit depth ' + header.depth);
      if (!(header.colourType in CHANNELS)) return fail('colour type ' + header.colourType);
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return fail('compression/filter/interlace');
    } else if (type === 'PLTE') {
      if (palette !== null) return fail('PLTE twice');
      if (header.colourType !== 3) return fail('PLTE with colour type ' + header.colourType);
      if (idat.length > 0) return fail('PLTE after IDAT');
      if (len === 0 || len % 3 !== 0 || len > 768) return fail('PLTE size');
      palette = data;
    } else if (type === 'tRNS') {
      if (trns !== null) return fail('tRNS twice');
      if (idat.length > 0) return fail('tRNS after IDAT');
      const ct = header.colourType;
      if (ct === 3) {
        if (palette === null) return fail('tRNS before PLTE');
        if (len > palette.length / 3) return fail('tRNS longer than palette');
      } else if (ct === 0 || ct === 2) {
        if (len !== (ct === 0 ? 2 : 6)) return fail('tRNS size for colour type ' + ct);
        for (let i = 0; i < len; i += 2) if (data[i] !== 0) return fail('tRNS sample over 255');
      } else return fail('tRNS with colour type ' + ct);
      trns = data;
    } else if (type === 'IDAT') {
      if (idatDone) return fail('IDAT not in a row');
      if (header.colourType === 3 && palette === null) return fail('IDAT before PLTE');
      idat.push(data);
    } else {
      if (len !== 0) return fail('IEND not empty');
      ended = true;
    }
  }
  if (!ended) return fail('no IEND');
  if (idat.length === 0) return fail('no IDAT');
  const { width, height, colourType } = header;
  const bpp = CHANNELS[colourType];
  const stride = width * bpp;
  const expected = height * (stride + 1);
  let raw;
  try {
    raw = inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat), { maxOutputLength: expected + 1 });
  } catch (err) {
    return fail('IDAT does not inflate: ' + String(err && err.message).split('\n')[0]);
  }
  if (raw.length !== expected) return fail('IDAT inflates to ' + raw.length + ', not ' + expected);

  const samples = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const ft = raw[y * (stride + 1)];
    if (ft > 4) return fail('row ' + y + ' filter ' + ft);
    const src = y * (stride + 1) + 1;
    const o = y * stride;
    const p = o - stride;
    if (ft === 0) {
      samples.set(raw.subarray(src, src + stride), o);
    } else if (ft === 1) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (i >= bpp ? samples[o + i - bpp] : 0);
    } else if (ft === 2) {
      for (let i = 0; i < stride; i++) samples[o + i] = raw[src + i] + (y > 0 ? samples[p + i] : 0);
    } else if (ft === 3) {
      for (let i = 0; i < stride; i++) {
        samples[o + i] = raw[src + i] + (((i >= bpp ? samples[o + i - bpp] : 0) + (y > 0 ? samples[p + i] : 0)) >> 1);
      }
    } else {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? samples[o + i - bpp] : 0;
        const b = y > 0 ? samples[p + i] : 0;
        const c = y > 0 && i >= bpp ? samples[p + i - bpp] : 0;
        samples[o + i] = raw[src + i] + paeth(a, b, c);
      }
    }
  }

  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  if (colourType === 6) {
    rgba.set(samples);
  } else if (colourType === 2) {
    const key = trns === null ? -1 : (trns[1] << 16) | (trns[3] << 8) | trns[5];
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 3, d += 4) {
      rgba[d] = samples[s];
      rgba[d + 1] = samples[s + 1];
      rgba[d + 2] = samples[s + 2];
      rgba[d + 3] = ((samples[s] << 16) | (samples[s + 1] << 8) | samples[s + 2]) === key ? 0 : 255;
    }
  } else if (colourType === 0) {
    const key = trns === null ? -1 : trns[1];
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const g = samples[i];
      rgba[d] = rgba[d + 1] = rgba[d + 2] = g;
      rgba[d + 3] = g === key ? 0 : 255;
    }
  } else if (colourType === 4) {
    for (let i = 0, s = 0, d = 0; i < n; i++, s += 2, d += 4) {
      rgba[d] = rgba[d + 1] = rgba[d + 2] = samples[s];
      rgba[d + 3] = samples[s + 1];
    }
  } else {
    const entries = palette.length / 3;
    const lut = new Uint8Array(entries * 4);
    for (let e = 0; e < entries; e++) {
      lut[e * 4] = palette[e * 3];
      lut[e * 4 + 1] = palette[e * 3 + 1];
      lut[e * 4 + 2] = palette[e * 3 + 2];
      lut[e * 4 + 3] = trns !== null && e < trns.length ? trns[e] : 255;
    }
    for (let i = 0, d = 0; i < n; i++, d += 4) {
      const e = samples[i];
      if (e >= entries) return fail('palette index ' + e);
      rgba[d] = lut[e * 4];
      rgba[d + 1] = lut[e * 4 + 1];
      rgba[d + 2] = lut[e * 4 + 2];
      rgba[d + 3] = lut[e * 4 + 3];
    }
  }
  return { ok: true, width, height, rgba };
}

// ---------------------------------------------------------------------------
// PNG filters. filterRow writes one row filtered by `type` (0 None, 1 Sub,
// 2 Up, 3 Average, 4 Paeth) into out. signedSum is the PNG spec's
// minimum-sum heuristic cost; pairsOf counts distinct neighbouring byte
// pairs, the fewest-pairs heuristic.
// ---------------------------------------------------------------------------

function filterRow(type, cur, prev, bpp, out) {
  const n = cur.length;
  if (type === 0) {
    out.set(cur);
  } else if (type === 1) {
    for (let i = 0; i < n; i++) out[i] = cur[i] - (i >= bpp ? cur[i - bpp] : 0);
  } else if (type === 2) {
    if (prev === null) {
      out.set(cur);
    } else {
      for (let i = 0; i < n; i++) out[i] = cur[i] - prev[i];
    }
  } else if (type === 3) {
    for (let i = 0; i < n; i++) {
      out[i] = cur[i] - (((i >= bpp ? cur[i - bpp] : 0) + (prev === null ? 0 : prev[i])) >> 1);
    }
  } else {
    for (let i = 0; i < n; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev === null ? 0 : prev[i];
      const c = prev !== null && i >= bpp ? prev[i - bpp] : 0;
      out[i] = cur[i] - paeth(a, b, c);
    }
  }
}

function signedSum(row) {
  let s = 0;
  for (let i = 0; i < row.length; i++) {
    const v = row[i];
    s += v < 128 ? v : 256 - v;
  }
  return s;
}

const PAIR_SEEN = new Uint32Array(65536);
let pairStamp = 0;

function pairsOf(row) {
  const stamp = ++pairStamp;
  const seen = PAIR_SEEN;
  let n = 0;
  for (let i = 1; i < row.length; i++) {
    const pair = (row[i - 1] << 8) | row[i];
    if (seen[pair] !== stamp) {
      seen[pair] = stamp;
      n++;
    }
  }
  return n;
}

// Filter every row of `samples` (height rows of width*bpp samples) by `choice`:
// a fixed filter type 0..4, or 'minsum' / 'pairs' (per-row adaptive, lowest
// type wins a tie). Returns the raw deflate input: each row behind its
// filter byte.
function filteredData(samples, width, height, bpp, choice) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  if (typeof choice === 'number') {
    for (let y = 0; y < height; y++) {
      const cur = samples.subarray(y * stride, (y + 1) * stride);
      const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
      const at = y * (stride + 1);
      raw[at] = choice;
      filterRow(choice, cur, prev, bpp, raw.subarray(at + 1, at + 1 + stride));
    }
    return raw;
  }
  const trial = [];
  for (let t = 0; t < 5; t++) trial.push(new Uint8Array(stride));
  const usePairs = choice === 'pairs';
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    let type = 0;
    let best = Infinity;
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t]);
      const cost = usePairs ? pairsOf(trial[t]) : signedSum(trial[t]);
      if (cost < best) {
        best = cost;
        type = t;
      }
    }
    raw[at] = type;
    raw.set(trial[type], at + 1);
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Image analysis and the forms an image can be written in, losslessly.
// ---------------------------------------------------------------------------

// What the image holds: whether every pixel is opaque, whether every pixel
// is grey, and its colours when there are at most 256 of them.
function analyse(rgba) {
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  let opaque = true;
  let grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = u32[i];
      const k = counts.get(c);
      if (k === undefined) {
        if (counts.size === 256) many = true;
        else counts.set(c, 1);
      } else counts.set(c, k + 1);
    }
  }
  const colours = many
    ? null
    : [...counts.keys()].map((c) => {
        const b = new Uint8Array(Uint32Array.of(c).buffer);
        return { rgba: [b[0], b[1], b[2], b[3]], word: c, count: counts.get(c) };
      });
  return { opaque, grey, colours };
}

// The one fully transparent value (grey or RGB) the image may key by tRNS
// instead of an alpha channel: every pixel opaque or that exact value at
// alpha 0, and no opaque pixel of the same value. Null when there is none.
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return null;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return null;
  }
  if (key === -1) return null;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return null;
  }
  return key;
}

// The image's samples in colour type `ct` (0, 2, 4 or 6) from its RGBA.
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 3];
    } else {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

// Order a palette's entries: transparent ones first (by alpha, so tRNS is
// short), then by `order`: 'count' (most used first), 'luminance',
// 'first' (first appearance in the image) or 'nearest' (a greedy walk
// through RGB space, so neighbouring indices hold near colours and the Sub
// filter's deltas stay small).
function paletteOrder(colours, order, firstSeen) {
  const lum = (c) => 299 * c.rgba[0] + 587 * c.rgba[1] + 114 * c.rgba[2];
  if (order === 'nearest') {
    const rest = [...colours].sort((x, y) => {
      const ta = x.rgba[3] === 255 ? 1 : 0;
      const tb = y.rgba[3] === 255 ? 1 : 0;
      if (ta !== tb) return ta - tb;
      if (ta === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
      return y.count - x.count || x.word - y.word;
    });
    const out = [];
    const used = new Set();
    let cur = rest[0];
    out.push(cur);
    used.add(cur.word);
    while (out.length < rest.length) {
      let best = null;
      let bestD = Infinity;
      for (const c of rest) {
        if (used.has(c.word)) continue;
        const dr = c.rgba[0] - cur.rgba[0];
        const dg = c.rgba[1] - cur.rgba[1];
        const db = c.rgba[2] - cur.rgba[2];
        const da = (c.rgba[3] - cur.rgba[3]) * 4;
        const d = dr * dr + dg * dg + db * db + da * da;
        if (d < bestD || (d === bestD && c.word < best.word)) {
          bestD = d;
          best = c;
        }
      }
      out.push(best);
      used.add(best.word);
      cur = best;
    }
    return out;
  }
  return [...colours].sort((x, y) => {
    const ta = x.rgba[3] === 255 ? 1 : 0;
    const tb = y.rgba[3] === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
    if (order === 'luminance') return lum(x) - lum(y) || x.word - y.word;
    if (order === 'first') return firstSeen.get(x.word) - firstSeen.get(y.word);
    return y.count - x.count || x.word - y.word;
  });
}

// The palette form: { plte, trns, indices }.
function paletteForm(rgba, colours, order, firstSeen) {
  const entries = paletteOrder(colours, order, firstSeen);
  const index = new Map(entries.map((c, i) => [c.word, i]));
  const plte = new Uint8Array(entries.length * 3);
  let transparent = 0;
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0];
    plte[i * 3 + 1] = c.rgba[1];
    plte[i * 3 + 2] = c.rgba[2];
    if (c.rgba[3] !== 255) transparent = i + 1;
  });
  const trns = transparent === 0 ? null : Uint8Array.from(entries.slice(0, transparent), (c) => c.rgba[3]);
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) indices[i] = index.get(u32[i]);
  return { plte, trns, indices };
}

// First-appearance position of every colour word in the image.
function firstSeenOf(rgba) {
  const n = rgba.length >>> 2;
  const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, n);
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const c = u32[i];
    if (!seen.has(c)) seen.set(c, i);
  }
  return seen;
}

// The forms the image can be written in: each { colourType, bpp, samples,
// plte, trns, filters }. A palette (one byte a pixel) whenever the image
// holds at most 256 colours; grey / grey+alpha when every pixel is grey;
// RGB / RGBA otherwise, with a tRNS key when one transparent value covers
// every non-opaque pixel.
function formsOf(rgba, pre) {
  const { opaque, grey, colours } = pre ?? analyse(rgba);
  const forms = [];
  // v5: no palette forms for grey images. A palette is 1 byte/px like
  // grey but pays a PLTE chunk on top, and it never won on any measured
  // grey instance (practice + val-A + val-B, 6 instances). Skipping the
  // 8 palette screen candidates saves ~1 s/set for 0 bytes.
  if (colours !== null && !grey) {
    const firstSeen = firstSeenOf(rgba);
    for (const order of ['count', 'luminance', 'first', 'nearest']) {
      const p = paletteForm(rgba, colours, order, firstSeen);
      forms.push({
        colourType: 3,
        bpp: 1,
        samples: p.indices,
        plte: p.plte,
        trns: p.trns,
        filters: [0, 'minsum'],
        label: 'pal-' + order,
      });
    }
    return forms;
  }
  const key = opaque ? null : transparentKey(rgba, grey);
  let ct;
  let trns = null;
  if (grey) {
    ct = opaque || key !== null ? 0 : 4;
    if (key !== null) trns = Uint8Array.of(0, key);
  } else {
    ct = opaque || key !== null ? 2 : 6;
    if (key !== null) trns = Uint8Array.of(0, key >>> 16, 0, (key >>> 8) & 0xff, 0, key & 0xff);
  }
  const bpp = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct];
  forms.push({
    colourType: ct,
    bpp,
    samples: samplesOf(rgba, ct),
    plte: null,
    trns,
    filters: [0, 1, 2, 4, 'minsum', 'pairs'],
    label: 'ct' + ct,
  });
  return forms;
}

// ---------------------------------------------------------------------------
// Screening and the final deflate.
// ---------------------------------------------------------------------------

// The bytes a form's PLTE and tRNS chunks take in its file.
function chunkBytes(form) {
  return (form.plte === null ? 0 : 12 + form.plte.length) + (form.trns === null ? 0 : 12 + form.trns.length);
}

// Brute-force filter choice (the reference's method, scale.mjs): each row
// tries all five filters, weighed by a real deflate at level 4 of the row
// behind the 32 KiB of filtered data written before it (as the dictionary),
// the smallest kept. Costs one small deflate per filter per row, but the
// cost it measures is the deflate's own, including the matches a filter
// enables across the row boundary — which the minsum/pairs/entropy
// heuristics cannot see.
const BRUTE_CONTEXT = 32768;
const BRUTE_LEVEL = 4;

function filteredBrute(samples, width, height, bpp) {
  const stride = width * bpp;
  const raw = new Uint8Array(height * (stride + 1));
  const trial = [];
  for (let t = 0; t < 5; t++) {
    const row = new Uint8Array(stride + 1);
    row[0] = t;
    trial.push(row);
  }
  for (let y = 0; y < height; y++) {
    const cur = samples.subarray(y * stride, (y + 1) * stride);
    const prev = y === 0 ? null : samples.subarray((y - 1) * stride, y * stride);
    const at = y * (stride + 1);
    const before = raw.subarray(Math.max(0, at - BRUTE_CONTEXT), at);
    let type = 0;
    let best = Infinity;
    for (let t = 0; t < 5; t++) {
      filterRow(t, cur, prev, bpp, trial[t].subarray(1));
      const cost = deflateSync(trial[t], before.length === 0 ? { level: BRUTE_LEVEL, memLevel: 9 } : { level: BRUTE_LEVEL, memLevel: 9, dictionary: before }).length;
      if (cost < best) {
        best = cost;
        type = t;
      }
    }
    raw.set(trial[type], at);
  }
  return raw;
}

// Screen every form and filter choice with a real zlib run at level 6 and
// keep the smallest total (zlib stream + PLTE/tRNS chunks). Returns
// { form, choice, raw } with the winner's filtered data. The winning
// choice is returned too: squeeze runs the brute-force pass only when it
// is adaptive (see squeeze).
function screen(rgba, width, height, pre) {
  let best = null;
  for (const form of formsOf(rgba, pre)) {
    const chunks = chunkBytes(form);
    for (const choice of form.filters) {
      const data = filteredData(form.samples, width, height, form.bpp, choice);
      const z = deflateSync(data, { level: 6, memLevel: 8 });
      const bytes = z.length + chunks;
      if (best === null || bytes < best.bytes) best = { form, choice, raw: data, bytes };
    }
  }
  return best;
}

// The final deflate of the winner's filtered data: the zopfli-class stream
// when it beats zlib level 9 on the same data, else zlib's. Returns the
// zlib stream (header + deflate + Adler-32).
//
// v5: no time guards — the tier below is a pure function of the filtered
// data's size, so the output is deterministic. Budget (measured VM CPU,
// kit scorer): practice total 48.0 s (val-A 56.6 s, val-B 53.8 s). The
// tiers are the v5 efficiency frontier: the small tier's chain 1024 is
// load-bearing on flat data (chain 512 loses 33 points on i001 alone),
// while the big tier's gain comes from the second parse iteration, not
// from a deeper chain (chain 256 costs +6 s/set for +16 points over
// chain 128; chain 512 costs +11 s for +27).
//
// v8: big tier back to iters 1 / maxParts 2 (v4's values). The second
// parse iteration buys ~63 practice points but costs +4.9 s CPU on
// practice and far more on the bigger val instances (val-A 56.6 s,
// val-B 53.8 s total) — on the grader's 60 s wall that is the timeout
// risk v5 itself flagged. The ~63 points are ~0.08% of the score and
// change nothing against the ~50k gap to top-50, while the CPU saving
// moves the hidden-set wall comfortably inside 60 s. Everything else
// is v5 unchanged: no clock reads anywhere, so the output stays a pure
// function of the input.
function deflateBest(raw) {
  const z9 = deflateSync(raw, { level: 9 });
  if (raw.length <= 1200000) {
    const mine = z2deflate(raw, { chain: 1024, iters: 3, maxParts: 8, nice: 258 });
    return mine.length < z9.length ? mine : z9;
  }
  if (raw.length <= 2000000) {
    const mine = z2deflate(raw, { chain: 256, iters: 1, maxParts: 4, nice: 258 });
    return mine.length < z9.length ? mine : z9;
  }
  const mine = z2deflate(raw, { chain: 128, iters: 1, maxParts: 2, nice: 258 });
  return mine.length < z9.length ? mine : z9;
}

// Assemble the answer PNG of `form` whose IDAT holds `zlib` (one zlib
// stream), then decode it again and check it pixel for pixel.
function pngOfForm(width, height, form, zlib) {
  const chunks = [['IHDR', ihdrOf(width, height, form.colourType)]];
  if (form.plte !== null) chunks.push(['PLTE', form.plte]);
  if (form.trns !== null) chunks.push(['tRNS', form.trns]);
  chunks.push(['IDAT', zlib]);
  chunks.push(['IEND', new Uint8Array(0)]);
  return pngOf(chunks);
}

// A stored PNG of the input (the starter's trivial answer): the fallback
// when anything about the compressed answer fails its self-check.
function storedPng(rgba, width, height) {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + 5 * blocks + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let at = 2;
  for (let k = 0; k < blocks; k++) {
    const from = k * 65535;
    const len = Math.min(65535, raw.length - from);
    zlib[at] = k === blocks - 1 ? 1 : 0;
    zlib[at + 1] = len & 0xff;
    zlib[at + 2] = len >>> 8;
    zlib[at + 3] = ~len & 0xff;
    zlib[at + 4] = (~len >>> 8) & 0xff;
    zlib.set(raw.subarray(from, from + len), at + 5);
    at += 5 + len;
  }
  new DataView(zlib.buffer).setUint32(at, adler32(raw));
  return pngOf([
    ['IHDR', ihdrOf(width, height, 6)],
    ['IDAT', zlib],
    ['IEND', new Uint8Array(0)],
  ]);
}

function sameRgba(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Compress one screenshot. Returns the answer PNG bytes.
function squeeze(rgba, width, height, pre) {
  const scr = screen(rgba, width, height, pre);
  const { form, choice } = scr;
  // Brute-force refinement on the winning form only, and only when the
  // screen winner used an adaptive filter choice ('minsum'/'pairs').
  // Measured on practice + val sets: whenever the winner was a fixed
  // filter, the brute-force raw lost by the zlib-6 check anyway (and on
  // palette forms it lost by the z2 check too), so running it there only
  // burns ~0.6 s/instance. When the winner is adaptive, brute wins on
  // the grey/alpha instances that carry the gain (i004 +4,205 B by
  // zlib-6, i003 +266 B). The choice is a pure function of the input.
  let bestRaw = scr.raw;
  let bestBytes = scr.bytes;
  if (choice === 'minsum' || choice === 'pairs') {
    const brute = filteredBrute(form.samples, width, height, form.bpp);
    const bz = deflateSync(brute, { level: 6, memLevel: 8 });
    if (bz.length + chunkBytes(form) < bestBytes) {
      bestRaw = brute;
      bestBytes = bz.length + chunkBytes(form);
    }
  }
  const zlib = deflateBest(bestRaw);
  const png = pngOfForm(width, height, form, zlib);
  const back = decodePng(png);
  if (back.ok && back.width === width && back.height === height && sameRgba(back.rgba, rgba)) return png;
  return storedPng(rgba, width, height);
}

// Main loop: see the end of the file (after every definition, since class
// declarations do not hoist).

// ---------------------------------------------------------------------------
// Zopfli-class deflate: hash-chain LZ77, optimal-parsing dynamic
// programming with a re-estimated Huffman cost model, block splitting and
// fixed-vs-dynamic block choice. Written from the DEFLATE format (RFC 1951)
// and the standard optimal-parsing idea; no third-party code.
//
// A block is at most BLOCK bytes. For each block:
//   1. findMatches: the longest match (and its distance) at every position,
//      hash chains over a 32 KiB window, capped chain walk, early exit on a
//      long-enough match.
//   2. optimalParse twice: first with fixed-Huffman costs, then with the
//      Huffman lengths the first parse's symbol frequencies give.
//   3. emit the block as fixed or dynamic Huffman, whichever is smaller in
//      exact bits. The whole stream is wrapped as zlib (0x78 0xDA + Adler-32).
// ---------------------------------------------------------------------------

const BLOCK = 200000;
const MAX_MATCH = 258;
const MIN_MATCH = 3;
const WINDOW = 32768;
// Records per position in the match frontier (z2's sparse sublen table).
// v5: 8 (was 4) — the truncation almost never bit, and the extra slots
// are free; they help a little on rich data.
const MAXREC = 8;

// Length symbols: base length and extra bits for symbols 257..285.
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
// Distance symbols: base distance and extra bits for symbols 0..29.
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// Length-symbol boundaries: the candidate match lengths the DP tries.
const LEN_STEPS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];

// Per-length lookups, built once.
const LEN_SYM = new Int16Array(MAX_MATCH + 1);
const LEN_SYM_EXT = new Int8Array(MAX_MATCH + 1);
{
  for (let l = MIN_MATCH; l <= MAX_MATCH; l++) {
    let s = 0;
    while (s < 28 && LEN_BASE[s + 1] <= l) s++;
    LEN_SYM[l] = 257 + s;
    LEN_SYM_EXT[l] = l - LEN_BASE[s];
  }
}
// Per-distance lookups (distance -> symbol, extra value).
const DIST_SYM = new Int16Array(WINDOW + 1);
const DIST_SYM_EXT = new Int16Array(WINDOW + 1);
{
  for (let d = 1; d <= WINDOW; d++) {
    let s = 0;
    while (s < 29 && DIST_BASE[s + 1] <= d) s++;
    DIST_SYM[d] = s;
    DIST_SYM_EXT[d] = d - DIST_BASE[s];
  }
}
// Fixed-Huffman code lengths (RFC 1951 3.2.6).
const FIXED_LIT_LEN = new Uint8Array(288);
for (let s = 0; s < 288; s++) FIXED_LIT_LEN[s] = s < 144 ? 8 : s < 256 ? 9 : s < 280 ? 7 : 8;
const FIXED_DIST_LEN = new Uint8Array(30).fill(5);

// --- Bit writer (LSB-first) into a preallocated buffer. ---
class BitWriter {
  constructor(capacity) {
    this.out = new Uint8Array(capacity);
    this.pos = 0;
    this.bitBuf = 0;
    this.bitCnt = 0;
  }
  put(code, len) {
    this.bitBuf |= code << this.bitCnt;
    this.bitCnt += len;
    while (this.bitCnt >= 8) {
      this.out[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf >>>= 8;
      this.bitCnt -= 8;
    }
  }
  flush() {
    if (this.bitCnt > 0) {
      this.out[this.pos++] = this.bitBuf & 0xff;
      this.bitBuf = 0;
      this.bitCnt = 0;
    }
  }
}

// --- Length-limited Huffman lengths from symbol frequencies (max 15 bits).
// Builds a Huffman tree with a binary heap, then applies zlib's overflow
// redistribution (gen_bitlen) and reassigns lengths by frequency order, so
// the result is always a valid prefix code with lengths <= maxBits.
function huffmanLengths(freq, maxBits) {
  const n = freq.length;
  const lengths = new Uint8Array(n);
  const syms = [];
  for (let s = 0; s < n; s++) if (freq[s] > 0) syms.push(s);
  if (syms.length === 0) return lengths;
  if (syms.length === 1) {
    lengths[syms[0]] = 1;
    return lengths;
  }
  // Heap of tree nodes: [freq, tiebreak, nodeIndex]; nodes in arrays.
  const nf = [];
  const nl = [];
  const nr = [];
  const ns = [];
  const heap = [];
  const hpush = (i) => {
    heap.push(i);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (nf[heap[p]] < nf[heap[c]] || (nf[heap[p]] === nf[heap[c]] && heap[p] < heap[c])) break;
      const t = heap[p];
      heap[p] = heap[c];
      heap[c] = t;
      c = p;
    }
  };
  const hpop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let p = 0;
      for (;;) {
        let c = p * 2 + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && (nf[heap[c + 1]] < nf[heap[c]] || (nf[heap[c + 1]] === nf[heap[c]] && heap[c + 1] < heap[c]))) c++;
        if (nf[heap[p]] < nf[heap[c]] || (nf[heap[p]] === nf[heap[c]] && heap[p] < heap[c])) break;
        const t = heap[p];
        heap[p] = heap[c];
        heap[c] = t;
        p = c;
      }
    }
    return top;
  };
  for (const s of syms) {
    const i = nf.length;
    nf.push(freq[s]);
    nl.push(-1);
    nr.push(-1);
    ns.push(s);
    hpush(i);
  }
  while (heap.length > 1) {
    const a = hpop();
    const b = hpop();
    const i = nf.length;
    nf.push(nf[a] + nf[b]);
    nl.push(a);
    nr.push(b);
    ns.push(-1);
    hpush(i);
  }
  const root = heap[0];
  // Depths of the leaves, by walking the tree.
  const leafDepth = new Map();
  const stack = [[root, 0]];
  while (stack.length > 0) {
    const [node, d] = stack.pop();
    if (ns[node] >= 0) leafDepth.set(ns[node], d);
    else {
      stack.push([nl[node], d + 1]);
      stack.push([nr[node], d + 1]);
    }
  }
  const blCount = new Int32Array(maxBits + 1);
  let overflow = 0;
  for (const s of syms) {
    let d = leafDepth.get(s);
    if (d > maxBits) {
      d = maxBits;
      overflow++;
    }
    if (d === 0) d = 1;
    lengths[s] = d;
    blCount[d]++;
  }
  if (overflow > 0) {
    // Capping the depths above raised the Kraft sum over 1. Each move
    // below lowers it by exactly 2^-maxBits, so the number of moves
    // needed is the excess measured in those units -- not overflow/2:
    // a leaf capped from depth maxBits+2 (or deeper) contributes more
    // than one unit of excess. (Using overflow/2 left Kraft at 1.0078
    // for a 14-symbol code-length code, which inflate rejects.)
    let excess = 0;
    for (const s of syms) excess += 1 << (maxBits - lengths[s]);
    excess -= 1 << maxBits;
    while (excess > 0) {
      let m = maxBits - 1;
      while (m > 0 && blCount[m] === 0) m--;
      if (m === 0) break; // cannot happen for a Huffman tree
      blCount[m]--;
      blCount[m + 1] += 2;
      blCount[maxBits]--;
      excess--;
    }
    // Reassign lengths by frequency order (most frequent gets shortest).
    const order = [...syms].sort((a, b) => freq[b] - freq[a] || a - b);
    let k = 0;
    for (let len = 1; len <= maxBits; len++) {
      for (let j = 0; j < blCount[len]; j++) lengths[order[k++]] = len;
    }
  }
  return lengths;
}

// Canonical Huffman codes from code lengths: { codes, } indexed by symbol.
function canonicalCodes(lengths) {
  const n = lengths.length;
  const codes = new Int32Array(n);
  const blCount = new Int32Array(16);
  for (let s = 0; s < n; s++) if (lengths[s] > 0) blCount[lengths[s]]++;
  const nextCode = new Int32Array(16);
  let code = 0;
  for (let len = 1; len <= 15; len++) {
    nextCode[len] = code;
    code = (code + blCount[len]) << 1;
  }
  for (let s = 0; s < n; s++) {
    const len = lengths[s];
    if (len > 0) {
      codes[s] = reverseBits(nextCode[len]++, len);
    }
  }
  return codes;
}

// Reverse the low `len` bits (DEFLATE writes Huffman codes MSB-first).
function reverseBits(code, len) {
  let r = 0;
  for (let i = 0; i < len; i++) {
    r = (r << 1) | (code & 1);
    code >>>= 1;
  }
  return r;
}


// Extra-bits counts per length and per distance.
const LEN_BITS = new Int8Array(MAX_MATCH + 1);
for (let l = MIN_MATCH; l <= MAX_MATCH; l++) LEN_BITS[l] = LEN_EXT[LEN_SYM[l] - 257];
const DIST_BITS = new Int16Array(WINDOW + 1);
for (let d = 1; d <= WINDOW; d++) DIST_BITS[d] = DIST_EXT[DIST_SYM[d]];

function hash3(data, i) {
  return ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 0x7fff;
}

function hash4(data, i) {
  // v5: 20-bit table (was 16-bit, 65536 buckets). Fewer hash collisions
  // share the chain budget, so the walk reaches more true candidates;
  // a small free gain everywhere, slightly cheaper.
  let h = data[i];
  h = ((h << 5) ^ data[i + 1]) & 0xfffff;
  h = ((h << 5) ^ data[i + 2]) & 0xfffff;
  h = ((h << 5) ^ data[i + 3]) & 0xfffff;
  return h;
}

// The length of the match between data[cand..] and data[i..], at most maxLen.
// Jumps over identical runs (zopfli's HASH_SAME): when both positions
// start runs of the same byte, the match covers the shorter run at once
// instead of one byte at a time. This is what makes long flat runs cheap
// to search: a run of 200 identical bytes is skipped in O(1).
function matchLen(data, cand, i, maxLen, same, winStart) {
  let len = 0;
  if (data[cand] === data[i]) {
    const sc = same[cand - winStart];
    const si = same[i - winStart];
    len = sc < si ? sc : si;
    if (len >= maxLen) return maxLen;
  }
  while (len < maxLen && data[cand + len] === data[i + len]) len++;
  return len;
}

// Per-position match records for the block [start, end) over the window
// [winStart, end). For each position stores up to MAXREC record pairs
// (length, distance): the candidates that set a new longest-match record
// while walking the hash chain newest-first, so record r covers lengths
// (prevLen, len] at distance dist — the Pareto frontier of the sublen
// table. Returns { cnt, recL, recD } indexed by position - start, each
// record occupying MAXREC slots.
//
// The main walk uses the 4-byte chain (matches of length >= 4); its
// buckets are far shallower than the 3-byte chain's on photo data, so the
// walk visits ~5x fewer hopeless candidates. Length-3 matches (whose 4th
// byte differs) are recovered from the 3-byte chain's head when no longer
// match was found. A long run of one byte short-circuits the walk
// (zopfli's HASH_SAME shortcut), which makes flat/filtered data cheap.
function findMatches2(data, start, end, winStart, chain, nice) {
  const n = end - start;
  const cnt = new Uint8Array(n);
  const recL = new Uint16Array(n * MAXREC);
  const recD = new Uint16Array(n * MAXREC);
  const head = new Int32Array(32768).fill(-1);
  const head4 = new Int32Array(1048576).fill(-1);
  // prev4 needs no fill: an entry is written when its position is inserted
  // into the chain, and only inserted positions are ever read back.
  const prev4 = new Int32Array(end - winStart);
  const total = data.length;
  // Run lengths of identical bytes starting at each position (capped at
  // 258), for the long-run shortcut.
  const same = new Uint16Array(end - winStart + 1);
  {
    let run = 0;
    for (let i = end - 1; i >= winStart; i--) {
      if (i + 1 < total && data[i] === data[i + 1]) run++;
      else run = 1;
      same[i - winStart] = run > 258 ? 258 : run;
    }
  }
  for (let i = winStart; i < start; i++) {
    if (i + 2 >= total) break;
    const h = hash3(data, i);
    head[h] = i;
    if (i + 3 < total) {
      const h4 = hash4(data, i);
      prev4[i - winStart] = head4[h4];
      head4[h4] = i;
    }
  }
  for (let i = start; i < end; i++) {
    const p = i - start;
    let bestLen = 0;
    let nrec = 0;
    const maxLen = Math.min(MAX_MATCH, end - i);
    if (maxLen >= MIN_MATCH && i + 2 < total) {
      // Long-run shortcut: a run of >= 258 identical bytes starting here
      // is a 258 match at distance 1, and no chain walk can beat it.
      if (same[i - winStart] >= MAX_MATCH && i > winStart && data[i - 1] === data[i]) {
        cnt[p] = 1;
        recL[p * MAXREC] = Math.min(MAX_MATCH, maxLen);
        recD[p * MAXREC] = 1;
        bestLen = Math.min(MAX_MATCH, maxLen);
      } else {
        // Seed with the distance-1 run match when the run continues here.
        if (i > winStart && data[i - 1] === data[i]) {
          const rl = same[i - winStart];
          if (rl >= MIN_MATCH) {
            bestLen = Math.min(rl, maxLen);
            recL[p * MAXREC] = bestLen;
            recD[p * MAXREC] = 1;
            nrec = 1;
          }
        }
        {
          // Main walk: the 4-byte chain.
          if (i + 3 < total) {
            const h4 = hash4(data, i);
            let cand = head4[h4];
            let chainLeft = chain;
            while (cand >= winStart && chainLeft-- > 0) {
              const dist = i - cand;
              if (dist > WINDOW) break;
              if (bestLen < 4 || data[cand + bestLen] === data[i + bestLen]) {
                const len = matchLen(data, cand, i, maxLen, same, winStart);
                // Guard: a hash collision can yield a candidate whose first
                // bytes differ (len < 3). Recording it would corrupt the
                // DP's length ranges (a length-2 "match" is symbol 256 =
                // end-of-block). Only real matches enter the record set.
                if (len >= MIN_MATCH && len > bestLen) {
                  bestLen = len;
                  if (nrec < MAXREC) {
                    recL[p * MAXREC + nrec] = len;
                    recD[p * MAXREC + nrec] = dist;
                    nrec++;
                  } else {
                    recL[p * MAXREC + MAXREC - 1] = len;
                    recD[p * MAXREC + MAXREC - 1] = dist;
                  }
                  if (len >= maxLen || len >= nice) break;
                }
              }
              cand = prev4[cand - winStart];
            }
          }
          // Length-3 fallback: the 3-byte chain's head, only when no
          // longer match was found (any >=4 match's candidate is in the
          // 4-byte chain too, so this only adds exact length-3 matches).
          if (nrec === 0) {
            const h3 = hash3(data, i);
            const cand = head[h3];
            if (cand >= winStart && i - cand <= WINDOW) {
              const len = matchLen(data, cand, i, Math.min(3, maxLen), same, winStart);
              if (len >= MIN_MATCH) {
                bestLen = len;
                recL[p * MAXREC] = len;
                recD[p * MAXREC] = i - cand;
                nrec = 1;
              }
            }
          }
        }
        cnt[p] = nrec;
      }
      const h2 = hash3(data, i);
      head[h2] = i;
      if (i + 3 < total) {
        const h4b = hash4(data, i);
        prev4[i - winStart] = head4[h4b];
        head4[h4b] = i;
      }
    }
  }
  return { cnt, recL, recD };
}

// Entropy costs (-log2 frequency, zero-frequency symbols priced as if they
// occurred once, zopfli's CalculateEntropy): the DP's cost model. Pricing
// absent symbols at 0 (as v1 did) made the DP chase symbols that cost a
// whole code length in the real tree.
function entropyCosts(litFreq, distFreq) {
  const litCost = new Float64Array(288);
  const distCost = new Float64Array(30);
  let total = 1;
  for (let s = 0; s < 288; s++) total += litFreq[s];
  const log2sum = Math.log2(total);
  for (let s = 0; s < 288; s++) litCost[s] = litFreq[s] === 0 ? log2sum : log2sum - Math.log2(litFreq[s]);
  total = 1;
  for (let s = 0; s < 30; s++) total += distFreq[s];
  const log2sumD = Math.log2(total);
  for (let s = 0; s < 30; s++) distCost[s] = distFreq[s] === 0 ? log2sumD : log2sumD - Math.log2(distFreq[s]);
  return { litCost, distCost };
}

function fixedCosts() {
  const litCost = new Float64Array(288);
  const distCost = new Float64Array(30);
  for (let s = 0; s < 288; s++) litCost[s] = FIXED_LIT_LEN[s];
  for (let s = 0; s < 30; s++) distCost[s] = 5;
  return { litCost, distCost };
}

// Optimal parse of [start, end) by DP over the match records. `costs` is
// { litCost[288], distCost[30] } (entropy or fixed). Returns tokens as a
// flat [len, dist, ...] list (len 1 / dist 0 = literal).
function optimalParse2(data, start, end, rec, costs) {
  const n = end - start;
  const dp = new Float64Array(n + 1).fill(Infinity);
  const choiceLen = new Int16Array(n + 1);
  const choiceDist = new Int32Array(n + 1);
  const { litCost, distCost } = costs;
  // Per-length match cost (length symbol + extra bits) and per-distance
  // cost, precomputed for this cost model.
  const lenCost = new Float64Array(MAX_MATCH + 1);
  for (let l = MIN_MATCH; l <= MAX_MATCH; l++) lenCost[l] = litCost[LEN_SYM[l]] + LEN_BITS[l];
  const distCostArr = new Float64Array(WINDOW + 1);
  for (let d = 1; d <= WINDOW; d++) distCostArr[d] = distCost[DIST_SYM[d]] + DIST_BITS[d];
  let minMatchCost = Infinity;
  for (let l = MIN_MATCH; l <= MAX_MATCH; l++) {
    const c = lenCost[l] + distCostArr[1];
    if (c < minMatchCost) minMatchCost = c;
  }
  dp[0] = 0;
  const { cnt, recL, recD } = rec;
  for (let i = 0; i < n; i++) {
    const base = dp[i];
    if (base === Infinity) continue;
    const lj = i + 1;
    const lc = base + litCost[data[start + i]];
    if (lc < dp[lj]) {
      dp[lj] = lc;
      choiceLen[lj] = 1;
      choiceDist[lj] = 0;
    }
    const p = i;
    const nrec = cnt[p];
    if (nrec === 0) continue;
    const minAdd = minMatchCost + base;
    let prevL = 0;
    for (let r = 0; r < nrec; r++) {
      const L = recL[p * MAXREC + r];
      const D = recD[p * MAXREC + r];
      if (L < MIN_MATCH) continue; // defence: a sub-3 record must never
      // shift prevL (a length-2 token would emit a bogus length symbol).
      if (L <= prevL) continue;
      const dc = distCostArr[D];
      // Candidate lengths: symbol boundaries in (prevL, L], plus L.
      for (let s = 0; s < LEN_STEPS.length; s++) {
        const l = LEN_STEPS[s];
        if (l <= prevL) continue;
        if (l > L) break;
        const j = i + l;
        if (dp[j] <= minAdd) continue;
        const c = base + lenCost[l] + dc;
        if (c < dp[j]) {
          dp[j] = c;
          choiceLen[j] = l;
          choiceDist[j] = D;
        }
      }
      if (L > prevL) {
        const l = L;
        const j = i + l;
        if (dp[j] > minAdd) {
          const c = base + lenCost[l] + dc;
          if (c < dp[j]) {
            dp[j] = c;
            choiceLen[j] = l;
            choiceDist[j] = D;
          }
        }
      }
      prevL = L;
    }
  }
  const tokens = [];
  let j = n;
  while (j > 0) {
    const l = choiceLen[j];
    const d = choiceDist[j];
    tokens.push(d, l);
    j -= l;
  }
  tokens.reverse();
  return tokens;
}

// Symbol frequencies of a token list (literals/lengths, distances).
function tokenFreqs(data, start, tokens) {
  const litFreq = new Int32Array(288);
  const distFreq = new Int32Array(30);
  let pos = start;
  for (let k = 0; k < tokens.length; k += 2) {
    const l = tokens[k];
    const d = tokens[k + 1];
    if (l === 1) {
      litFreq[data[pos]]++;
      pos++;
    } else {
      litFreq[LEN_SYM[l]]++;
      distFreq[DIST_SYM[d]]++;
      pos += l;
    }
  }
  litFreq[256]++; // end of block
  return { litFreq, distFreq };
}

// --- Block emission ---

const FIXED_LIT_CODES = canonicalCodes(FIXED_LIT_LEN);
const FIXED_DIST_CODES = canonicalCodes(FIXED_DIST_LEN);

// The bit size of the block as fixed Huffman (header + tokens + end symbol).
function fixedBits(data, start, tokens) {
  let bits = 3 + 7;
  let pos = start;
  for (let k = 0; k < tokens.length; k += 2) {
    const l = tokens[k];
    const d = tokens[k + 1];
    if (l === 1) {
      bits += FIXED_LIT_LEN[data[pos]];
      pos++;
    } else {
      bits += FIXED_LIT_LEN[LEN_SYM[l]] + LEN_BITS[l] + 5 + DIST_BITS[d];
      pos += l;
    }
  }
  return bits;
}

function emitTokensFixed(bw, data, start, tokens, isLast) {
  bw.put(isLast ? 1 : 0, 1);
  bw.put(1, 2); // BTYPE 01
  let pos = start;
  for (let k = 0; k < tokens.length; k += 2) {
    const l = tokens[k];
    const d = tokens[k + 1];
    if (l === 1) {
      const b = data[pos];
      bw.put(FIXED_LIT_CODES[b], FIXED_LIT_LEN[b]);
      pos++;
    } else {
      const sym = LEN_SYM[l];
      bw.put(FIXED_LIT_CODES[sym], FIXED_LIT_LEN[sym]);
      if (LEN_BITS[l] > 0) bw.put(l - LEN_BASE[sym - 257], LEN_BITS[l]);
      const dsym = DIST_SYM[d];
      bw.put(FIXED_DIST_CODES[dsym], 5);
      if (DIST_BITS[d] > 0) bw.put(d - DIST_BASE[dsym], DIST_BITS[d]);
      pos += l;
    }
  }
  bw.put(FIXED_LIT_CODES[256], FIXED_LIT_LEN[256]);
}

const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function emitTokensDynamic(bw, data, start, tokens, isLast, litLen, distLen) {
  const litCodes = canonicalCodes(litLen);
  const distCodes = canonicalCodes(distLen);
  let nLit = 286;
  while (nLit > 257 && litLen[nLit - 1] === 0) nLit--;
  let nDist = 30;
  while (nDist > 1 && distLen[nDist - 1] === 0) nDist--;
  const all = new Uint8Array(nLit + nDist);
  all.set(litLen.subarray(0, nLit), 0);
  all.set(distLen.subarray(0, nDist), nLit);
  // Run-length encode the code lengths: [symbol, extraValue, extraBits].
  const rle = [];
  let i = 0;
  while (i < all.length) {
    const v = all[i];
    if (v === 0) {
      let run = 1;
      while (i + run < all.length && all[i + run] === 0) run++;
      let r = run;
      while (r >= 11) {
        const take = Math.min(r, 138);
        rle.push([18, take - 11, 7]);
        r -= take;
      }
      if (r >= 3) {
        rle.push([17, r - 3, 3]);
        r = 0;
      }
      while (r-- > 0) rle.push([0, 0, 0]);
      i += run;
    } else {
      let run = 1;
      while (i + run < all.length && all[i + run] === v) run++;
      rle.push([v, 0, 0]);
      let r = run - 1;
      while (r >= 3) {
        const take = Math.min(r, 6);
        rle.push([16, take - 3, 2]);
        r -= take;
      }
      while (r-- > 0) rle.push([v, 0, 0]);
      i += run;
    }
  }
  const clFreq = new Int32Array(19);
  for (let k = 0; k < rle.length; k++) clFreq[rle[k][0]]++;
  const clLen = huffmanLengths(clFreq, 7);
  const clCodes = canonicalCodes(clLen);
  let hclen = 19;
  while (hclen > 4 && clLen[CL_ORDER[hclen - 1]] === 0) hclen--;
  bw.put(isLast ? 1 : 0, 1);
  bw.put(2, 2); // BTYPE 10
  bw.put(nLit - 257, 5);
  bw.put(nDist - 1, 5);
  bw.put(hclen - 4, 4);
  for (let k = 0; k < hclen; k++) bw.put(clLen[CL_ORDER[k]], 3);
  for (let k = 0; k < rle.length; k++) {
    const s = rle[k][0];
    bw.put(clCodes[s], clLen[s]);
    if (rle[k][2] > 0) bw.put(rle[k][1], rle[k][2]);
  }
  let pos = start;
  for (let k = 0; k < tokens.length; k += 2) {
    const l = tokens[k];
    const d = tokens[k + 1];
    if (l === 1) {
      const b = data[pos];
      bw.put(litCodes[b], litLen[b]);
      pos++;
    } else {
      const sym = LEN_SYM[l];
      bw.put(litCodes[sym], litLen[sym]);
      if (LEN_BITS[l] > 0) bw.put(l - LEN_BASE[sym - 257], LEN_BITS[l]);
      const dsym = DIST_SYM[d];
      bw.put(distCodes[dsym], distLen[dsym]);
      if (DIST_BITS[d] > 0) bw.put(d - DIST_BASE[dsym], DIST_BITS[d]);
      pos += l;
    }
  }
  bw.put(litCodes[256], litLen[256]);
}

// Exact bit size of a token list as a dynamic-Huffman block (header + tokens).
function dynamicBits(data, start, tokens, litLen, distLen) {
  let nLit = 286;
  while (nLit > 257 && litLen[nLit - 1] === 0) nLit--;
  let nDist = 30;
  while (nDist > 1 && distLen[nDist - 1] === 0) nDist--;
  const all = new Uint8Array(nLit + nDist);
  all.set(litLen.subarray(0, nLit), 0);
  all.set(distLen.subarray(0, nDist), nLit);
  const rle = [];
  let i = 0;
  while (i < all.length) {
    const v = all[i];
    if (v === 0) {
      let run = 1;
      while (i + run < all.length && all[i + run] === 0) run++;
      let r = run;
      while (r >= 11) {
        const take = Math.min(r, 138);
        rle.push([18, take - 11, 7]);
        r -= take;
      }
      if (r >= 3) {
        rle.push([17, r - 3, 3]);
        r = 0;
      }
      while (r-- > 0) rle.push([0, 0, 0]);
      i += run;
    } else {
      let run = 1;
      while (i + run < all.length && all[i + run] === v) run++;
      rle.push([v, 0, 0]);
      let r = run - 1;
      while (r >= 3) {
        const take = Math.min(r, 6);
        rle.push([16, take - 3, 2]);
        r -= take;
      }
      while (r-- > 0) rle.push([v, 0, 0]);
      i += run;
    }
  }
  const clFreq = new Int32Array(19);
  for (let k = 0; k < rle.length; k++) clFreq[rle[k][0]]++;
  const clLen = huffmanLengths(clFreq, 7);
  let hclen = 19;
  while (hclen > 4 && clLen[CL_ORDER[hclen - 1]] === 0) hclen--;
  let bits = 3 + 5 + 5 + 4 + hclen * 3;
  for (let k = 0; k < rle.length; k++) bits += clLen[rle[k][0]] + rle[k][2];
  let pos = start;
  for (let k = 0; k < tokens.length; k += 2) {
    const l = tokens[k];
    const d = tokens[k + 1];
    if (l === 1) {
      bits += litLen[data[pos]];
      pos++;
    } else {
      bits += litLen[LEN_SYM[l]] + LEN_BITS[l] + distLen[DIST_SYM[d]] + DIST_BITS[d];
      pos += l;
    }
  }
  bits += litLen[256];
  return bits;
}

// Exact bit size of a token list in its cheapest block form.
function blockBits(data, start, tokens) {
  const f = tokenFreqs(data, start, tokens);
  const litLen = huffmanLengths(f.litFreq, 15);
  const distLen = huffmanLengths(f.distFreq, 15);
  if (distLen.every((v) => v === 0)) distLen[0] = 1;
  const fb = fixedBits(data, start, tokens);
  const db = dynamicBits(data, start, tokens, litLen, distLen);
  return { bits: Math.min(fb, db), litLen, distLen, fixed: fb <= db };
}

// One block [start, end): iterate the optimal parse up to `iters` times
// (first with fixed costs, then with entropy costs from the previous
// parse), keeping the token set with the smallest exact bit size.
// Returns { tokens, bits, litLen, distLen, fixed }.
function parseBlock(data, start, end, rec, iters) {
  let best = null;
  let costs = fixedCosts();
  for (let it = 0; it < iters; it++) {
    const tokens = optimalParse2(data, start, end, rec, costs);
    const bb = blockBits(data, start, tokens);
    if (best === null || bb.bits < best.bits) best = { tokens, ...bb };
    const f = tokenFreqs(data, start, tokens);
    costs = entropyCosts(f.litFreq, f.distFreq);
  }
  return best;
}

// Block splitting on a token stream (zopfli's BlockSplitLZ77, coarse):
// try splitting the token range [ts, te) at the best point by exact bit
// cost, recursing while a split helps and parts stay above minTokens.
// Returns an array of [tokenStart, tokenEnd] ranges.
function splitTokens(data, start, tokens, maxParts) {
  const ranges = [[0, tokens.length / 2]];
  // Token boundaries in input positions: token k covers input positions.
  const tokPos = new Int32Array(tokens.length / 2 + 1);
  {
    let pos = start;
    for (let k = 0, t = 0; k < tokens.length; k += 2, t++) {
      tokPos[t] = pos;
      pos += tokens[k];
    }
    tokPos[tokens.length / 2] = pos;
  }
  const costOf = (a, b) => {
    if (b <= a) return 0;
    return blockBits(data, tokPos[a], tokens.slice(a * 2, b * 2)).bits;
  };
  const done = new Set();
  let parts = [[0, tokens.length / 2]];
  while (parts.length < maxParts) {
    // Largest unsplit part.
    let bi = -1;
    let blen = 10;
    for (let i = 0; i < parts.length; i++) {
      const len = parts[i][1] - parts[i][0];
      if (len > blen && !done.has(i)) {
        blen = len;
        bi = i;
      }
    }
    if (bi === -1) break;
    const [s, e] = parts[bi];
    const orig = costOf(s, e);
    // 9-point search for the best split (zopfli's FindMinimum, coarse).
    let lo = s + 1;
    let hi = e - 1;
    let bestSplit = -1;
    let bestCost = Infinity;
    for (;;) {
      if (hi - lo <= 9) {
        for (let i = lo; i <= hi; i++) {
          const c = costOf(s, i) + costOf(i, e);
          if (c < bestCost) {
            bestCost = c;
            bestSplit = i;
          }
        }
        break;
      }
      const step = Math.floor((hi - lo) / 10);
      let bi2 = -1;
      let bc = Infinity;
      for (let q = 1; q <= 9; q++) {
        const i = lo + q * step;
        const c = costOf(s, i) + costOf(i, e);
        if (c < bc) {
          bc = c;
          bi2 = i;
        }
      }
      if (bc >= bestCost) break;
      bestCost = bc;
      bestSplit = bi2;
      lo = Math.max(s + 1, bi2 - step);
      hi = Math.min(e - 1, bi2 + step);
    }
    if (bestSplit === -1 || bestCost >= orig) {
      done.add(bi);
      continue;
    }
    parts.splice(bi, 1, [s, bestSplit], [bestSplit, e]);
  }
  return { parts, tokPos };
}

// The z2 deflate of `raw`: a zlib stream.
// opts: { chain=1024, nice=258, iters=5, blockSize=200000, maxParts=8 }
function z2deflate(raw, opts = {}) {
  const chain = opts.chain ?? 1024;
  const nice = opts.nice ?? 258;
  const iters = opts.iters ?? 5;
  const blockSize = opts.blockSize ?? 200000;
  const maxParts = opts.maxParts ?? 8;
  const n = raw.length;
  const bw = new BitWriter(n + (n >> 2) + 65536);
  bw.out[0] = 0x78;
  bw.out[1] = 0xda;
  bw.pos = 2;
  let pos = 0;
  while (pos < n) {
    const end = Math.min(n, pos + blockSize);
    const winStart = Math.max(0, pos - WINDOW);
    const rec = findMatches2(raw, pos, end, winStart, chain, nice);
    // First parse of the whole block (fixed costs, 1 iteration) for the
    // split decision, then split, then iterate each part.
    const first = parseBlock(raw, pos, end, rec, 1);
    let segments;
    if (maxParts > 1 && first.tokens.length / 2 >= 20) {
      const sp = splitTokens(raw, pos, first.tokens, maxParts);
      segments = sp.parts.map(([a, b]) => [sp.tokPos[a], sp.tokPos[b]]);
    } else {
      segments = [[pos, end]];
    }
    for (let s = 0; s < segments.length; s++) {
      const [bs, be] = segments[s];
      const isLast = end === n && s === segments.length - 1;
      // Restrict the records to this segment: build a sub-record view by
      // offsetting (records are per absolute position; optimalParse2 takes
      // absolute start/end and indexes rec by position-start of the BLOCK,
      // so slice the record arrays to the segment).
      const off = bs - pos;
      const sub = {
        cnt: rec.cnt.subarray(off, off + (be - bs)),
        recL: rec.recL.subarray(off * MAXREC, off * MAXREC + (be - bs) * MAXREC),
        recD: rec.recD.subarray(off * MAXREC, off * MAXREC + (be - bs) * MAXREC),
      };
      const parsed = segments.length === 1 && iters === 1 ? first : parseBlock(raw, bs, be, sub, iters);
      // Recompute exact bits for the chosen tokens (parseBlock already
      // returns them in `bits`/`fixed`/`litLen`/`distLen`).
      if (parsed.fixed) emitTokensFixed(bw, raw, bs, parsed.tokens, isLast);
      else emitTokensDynamic(bw, raw, bs, parsed.tokens, isLast, parsed.litLen, parsed.distLen);
    }
    pos = end;
  }
  bw.flush();
  const adler = adler32(raw);
  bw.out[bw.pos++] = (adler >>> 24) & 0xff;
  bw.out[bw.pos++] = (adler >>> 16) & 0xff;
  bw.out[bw.pos++] = (adler >>> 8) & 0xff;
  bw.out[bw.pos++] = adler & 0xff;
  return bw.out.subarray(0, bw.pos);
}
// ---------------------------------------------------------------------------
// Main: every instance under /input, in sorted order.
// ---------------------------------------------------------------------------

// Main: every instance under /input, in sorted (id) order.
//
// v5: id order, not v4's guard-sensitive order. With no guards there is
// no degraded instance to protect, and the order changes nothing about
// the bytes: each instance is compressed independently, and the output
// for an instance depends only on its own input bytes. (The analyse
// pass is still reused as squeeze's `pre`.)
for (const id of readdirSync(INPUT_DIR).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(INPUT_DIR, id, 'image.png'))));
  if (!image.ok) throw new Error(id + '/image.png: ' + image.why);
  const pre = analyse(image.rgba);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'image.png'), squeeze(image.rgba, image.width, image.height, pre));
}
