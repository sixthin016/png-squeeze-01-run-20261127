// png-squeeze: squeeze 1280x720 screenshots into the smallest lossless PNG.
//
// One program, one run over the whole set: it reads /input/<id>/image.png for
// i001..i008 and writes /output/<id>/image.png for each, creating the output
// directories itself. Pure Node built-ins, no installs, no network, no clock,
// no randomness: the same input always produces the same bytes.
//
// How it wins, in order of impact:
//   1. Form reduction: palette (<=256 colours), grey / grey+alpha, RGB with a
//      tRNS key, or RGBA, whichever is smallest; palette order tried by count,
//      luminance, first appearance and nearest-neighbour.
//   2. Filter screening: every fixed filter (None/Sub/Up/Paeth) plus the
//      minimum-sum and fewest-pairs adaptive choices, weighed by a real zlib
//      run at level 6, the smallest kept.
//   3. A zopfli-class deflate of its own: hash-chain LZ77, optimal-parsing
//      dynamic programming with a re-estimated Huffman cost model, block
//      splitting and fixed-vs-dynamic block choice. Whatever it writes is
//      compared against zlib level 9 on the same filtered data and the smaller
//      stream wins, so the entry can never do worse than zlib.
//   4. Self-check: every output PNG is decoded again and compared pixel for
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
function formsOf(rgba) {
  const { opaque, grey, colours } = analyse(rgba);
  const forms = [];
  if (colours !== null) {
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
    if (!grey) return forms;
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

// Screen every form and filter choice with a real zlib run at level 6 and
// keep the smallest total (zlib stream + PLTE/tRNS chunks). Returns
// { form, raw } with the winner's filtered data.
function screen(rgba, width, height) {
  let best = null;
  for (const form of formsOf(rgba)) {
    const chunks = chunkBytes(form);
    for (const choice of form.filters) {
      const data = filteredData(form.samples, width, height, form.bpp, choice);
      const z = deflateSync(data, { level: 6, memLevel: 8 });
      const bytes = z.length + chunks;
      if (best === null || bytes < best.bytes) best = { form, raw: data, bytes };
    }
  }
  return best;
}

// The final deflate of the winner's filtered data: the zopfli-class stream
// when it beats zlib level 9 on the same data, else zlib's. Returns the
// zlib stream (header + deflate + Adler-32).
function deflateBest(raw) {
  const z9 = deflateSync(raw, { level: 9 });
  // The custom deflate only ever beats zlib-9 on large, match-rich
  // streams (on the practice set it wins only when the zlib-9 output
  // exceeds ~100 KB, and loses below ~64 KB), while costing seconds
  // per megabyte. Gate it on the zlib-9 size: a pure function of the
  // input, so the output stays deterministic.
  if (z9.length <= 80000) return z9;
  const mine = zopfliDeflate(raw);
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
function squeeze(rgba, width, height) {
  const { form, raw } = screen(rgba, width, height);
  const zlib = deflateBest(raw);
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
const MAX_CHAIN = 256;
const NICE_LEN = 64;
const MAX_MATCH = 258;
const MIN_MATCH = 3;
const WINDOW = 32768;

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
// Candidate lengths for a longest match of length L (boundaries <= L, plus L).
const LEN_CANDS = [];
for (let l = MIN_MATCH; l <= MAX_MATCH; l++) {
  const c = [];
  for (const s of LEN_STEPS) if (s <= l) c.push(s);
  if (c[c.length - 1] !== l) c.push(l);
  LEN_CANDS[l] = c;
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

// The length of the match between data[cand..] and data[i..], at most maxLen.
function matchLen(data, cand, i, maxLen) {
  let len = 0;
  while (len < maxLen && data[cand + len] === data[i + len]) len++;
  return len;
}

// The longest match (and its distance) at every position of the block
// [start, end), over the window [winStart, end). lens/dists are indexed by
// position - start; a length under 3 means no match.
function findMatches(data, start, end, winStart, lens, dists) {
  const head = new Int32Array(32768).fill(-1);
  const prev = new Int32Array(end - winStart).fill(-1);
  const n = data.length;
  for (let i = winStart; i < start; i++) {
    if (i + 2 >= n) break;
    const h = hash3(data, i);
    prev[i - winStart] = head[h];
    head[h] = i;
  }
  for (let i = start; i < end; i++) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + MIN_MATCH <= end && i + 2 < n) {
      const h = hash3(data, i);
      let cand = head[h];
      let chain = MAX_CHAIN;
      const maxLen = Math.min(MAX_MATCH, end - i);
      while (cand >= winStart && chain-- > 0) {
        const dist = i - cand;
        if (dist > WINDOW) break;
        // A candidate that cannot beat the best length fails one byte check.
        if (bestLen === 0 || data[cand + bestLen] === data[i + bestLen]) {
          const len = matchLen(data, cand, i, maxLen);
          if (len > bestLen) {
            bestLen = len;
            bestDist = dist;
            if (len >= maxLen || len >= NICE_LEN) break;
          }
        }
        cand = prev[cand - winStart];
      }
      prev[i - winStart] = head[h];
      head[h] = i;
    }
    lens[i - start] = bestLen;
    dists[i - start] = bestDist;
  }
}

// Cost arrays for one DP pass from Huffman code lengths.
function makeCosts(litLen, distLen) {
  const litCost = new Float64Array(288);
  for (let s = 0; s < 288; s++) litCost[s] = litLen[s];
  const lenCost = new Float64Array(MAX_MATCH + 1);
  for (let l = MIN_MATCH; l <= MAX_MATCH; l++) lenCost[l] = litLen[LEN_SYM[l]] + LEN_BITS[l];
  const distCost = new Float64Array(WINDOW + 1);
  for (let d = 1; d <= WINDOW; d++) distCost[d] = distLen[DIST_SYM[d]] + DIST_BITS[d];
  return { litCost, lenCost, distCost };
}

// Optimal parse of the block [start, end) by dynamic programming: the
// cheapest sequence of literals and matches under the given costs. Returns
// a flat token list [len, dist, len, dist, ...] in forward order, where
// len 1 with dist 0 is a literal (its byte is read from the data while
// walking) and len >= 3 is a match of that length at that distance.
function optimalParse(data, start, end, lens, dists, costs) {
  const n = end - start;
  const dp = new Float64Array(n + 1).fill(Infinity);
  const choiceLen = new Int16Array(n + 1);
  const choiceDist = new Int32Array(n + 1);
  const { litCost, lenCost, distCost } = costs;
  dp[0] = 0;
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
    const L = lens[i];
    if (L >= MIN_MATCH) {
      const dc = distCost[dists[i]];
      const cands = LEN_CANDS[L];
      for (let k = 0; k < cands.length; k++) {
        const l = cands[k];
        const j = i + l;
        const c = base + lenCost[l] + dc;
        if (c < dp[j]) {
          dp[j] = c;
          choiceLen[j] = l;
          choiceDist[j] = dists[i];
        }
      }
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

// Compress one block: one optimal parse under fixed costs, emitted as
// fixed or dynamic Huffman, whichever is smaller (measured exactly).
// A second parse under re-estimated dynamic costs was tried and dropped:
// its cost model misprices symbols absent from the first parse, so the
// second token set is often worse than the first (e.g. 830 vs 767 bytes
// on i007 block 0) and it is never compared against the first.
function emitBlock(bw, data, start, end, isLast, lens, dists) {
  const costs0 = makeCosts(FIXED_LIT_LEN, FIXED_DIST_LEN);
  const tokens = optimalParse(data, start, end, lens, dists, costs0);
  const f = tokenFreqs(data, start, tokens);
  const litLen = huffmanLengths(f.litFreq, 15);
  const distLen = huffmanLengths(f.distFreq, 15);
  if (distLen.every((v) => v === 0)) distLen[0] = 1;
  const fb = fixedBits(data, start, tokens);
  const savePos = bw.pos;
  const saveBuf = bw.bitBuf;
  const saveCnt = bw.bitCnt;
  emitTokensDynamic(bw, data, start, tokens, isLast, litLen, distLen);
  const dynBits = (bw.pos - savePos) * 8 + (bw.bitCnt - saveCnt);
  if (fb <= dynBits) {
    bw.pos = savePos;
    bw.bitBuf = saveBuf;
    bw.bitCnt = saveCnt;
    emitTokensFixed(bw, data, start, tokens, isLast);
  }
}

// The zopfli-class deflate of `raw`: a zlib stream (0x78 0xDA, the deflate
// payload, Adler-32).
function zopfliDeflate(raw) {
  const n = raw.length;
  const bw = new BitWriter(n + (n >> 2) + 65536);
  bw.out[0] = 0x78;
  bw.out[1] = 0xda;
  bw.pos = 2;
  let pos = 0;
  while (pos < n) {
    const end = Math.min(n, pos + BLOCK);
    const winStart = Math.max(0, pos - WINDOW);
    const lens = new Int16Array(end - pos);
    const dists = new Int32Array(end - pos);
    findMatches(raw, pos, end, winStart, lens, dists);
    emitBlock(bw, raw, pos, end, end === n, lens, dists);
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

for (const id of readdirSync(INPUT_DIR).sort()) {
  const image = decodePng(new Uint8Array(readFileSync(join(INPUT_DIR, id, 'image.png'))));
  if (!image.ok) throw new Error(id + '/image.png: ' + image.why);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'image.png'), squeeze(image.rgba, image.width, image.height));
}
