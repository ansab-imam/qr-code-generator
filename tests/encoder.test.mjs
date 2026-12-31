import test from 'node:test';
import assert from 'node:assert/strict';

await import('../qr.js');
const {
  encode, byteCapacity, numDataCodewords, rsEncode, formatInfoBits, versionInfoBits,
  alignmentPositions, ECC_CODEWORDS_PER_BLOCK, NUM_ERROR_CORRECTION_BLOCKS, ECL,
  toSvg, pixelLayout, normaliseMargin, buildWifi,
} = globalThis.QR;

const LEVELS = ['L', 'M', 'Q', 'H'];

// --- Reference values from the QR code specification ---------------------------

test('byte-mode capacity matches the published table', () => {
  const table = {
    1: [17, 14, 11, 7], 2: [32, 26, 20, 14], 3: [53, 42, 32, 24], 4: [78, 62, 46, 34],
    5: [106, 84, 60, 44], 6: [134, 106, 74, 58], 7: [154, 122, 86, 64], 10: [271, 213, 151, 119],
    20: [858, 666, 482, 382], 40: [2953, 2331, 1663, 1273],
  };
  for (const [v, caps] of Object.entries(table)) {
    LEVELS.forEach((ecl, i) => assert.equal(byteCapacity(Number(v), ecl), caps[i], `v${v}-${ecl}`));
  }
});

test('data codeword totals match the spec for every version', () => {
  // Total codewords per version from the spec (data + error correction).
  const total = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733, 815, 901, 991, 1085,
    1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051, 2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706];
  for (let v = 1; v <= 40; v++) {
    LEVELS.forEach((ecl) => {
      const e = ECL[ecl].ordinal;
      const ecc = ECC_CODEWORDS_PER_BLOCK[e][v] * NUM_ERROR_CORRECTION_BLOCKS[e][v];
      assert.equal(numDataCodewords(v, ecl) + ecc, total[v], `v${v}-${ecl}`);
    });
  }
  assert.deepEqual(LEVELS.map((l) => numDataCodewords(40, l)), [2956, 2334, 1666, 1276]);
});

test('Reed-Solomon matches the worked "HELLO WORLD" 1-M example', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsEncode(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format information bits match the spec table', () => {
  assert.equal(formatInfoBits('L', 0).toString(2).padStart(15, '0'), '111011111000100');
  assert.equal(formatInfoBits('M', 0).toString(2).padStart(15, '0'), '101010000010010');
  assert.equal(formatInfoBits('Q', 0).toString(2).padStart(15, '0'), '011010101011111');
  assert.equal(formatInfoBits('H', 0).toString(2).padStart(15, '0'), '001011010001001');
  assert.equal(formatInfoBits('M', 5).toString(2).padStart(15, '0'), '100000011001110');
});

test('version information bits match the spec table', () => {
  assert.equal(versionInfoBits(7), 0x07c94);
  assert.equal(versionInfoBits(8), 0x085bc);
  assert.equal(versionInfoBits(21), 0x15683);
  assert.equal(versionInfoBits(40), 0x28c69);
});

test('alignment pattern centres match the spec table', () => {
  assert.deepEqual(alignmentPositions(1), []);
  assert.deepEqual(alignmentPositions(2), [6, 18]);
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.deepEqual(alignmentPositions(15), [6, 26, 48, 70]);
  assert.deepEqual(alignmentPositions(32), [6, 34, 60, 86, 112, 138]);
  assert.deepEqual(alignmentPositions(36), [6, 24, 50, 76, 102, 128, 154]);
  assert.deepEqual(alignmentPositions(40), [6, 30, 58, 86, 114, 142, 170]);
});

// --- Size of the symbol for known inputs --------------------------------------

test('known inputs produce the expected version and module size', () => {
  const url = 'https://example.com'; // 19 bytes
  assert.deepEqual(pick(encode(url, { ecl: 'L' })), { version: 2, size: 25 });
  assert.deepEqual(pick(encode(url, { ecl: 'M' })), { version: 2, size: 25 });
  assert.deepEqual(pick(encode(url, { ecl: 'H' })), { version: 3, size: 29 });
  assert.deepEqual(pick(encode('Hello', { ecl: 'M' })), { version: 1, size: 21 });
  const wifi = buildWifi({ ssid: 'Northwind Guest', password: 'coffee-2026' }); // 44 bytes
  assert.deepEqual(pick(encode(wifi, { ecl: 'M' })), { version: 4, size: 33 });
  assert.deepEqual(pick(encode('x'.repeat(2331), { ecl: 'M' })), { version: 40, size: 177 });
});

test('modules is a square boolean grid of size 4v + 17', () => {
  const qr = encode('https://northwind.example/menu', { ecl: 'Q' });
  assert.equal(qr.size, qr.version * 4 + 17);
  assert.equal(qr.modules.length, qr.size);
  qr.modules.forEach((row) => {
    assert.equal(row.length, qr.size);
    row.forEach((m) => assert.equal(typeof m, 'boolean'));
  });
});

test('version boundaries: exactly at capacity fits, one more byte steps up', () => {
  for (const ecl of LEVELS) {
    for (const v of [1, 9, 10, 26, 39]) {
      const cap = byteCapacity(v, ecl);
      assert.equal(encode('a'.repeat(cap), { ecl }).version, v, `${ecl} v${v} full`);
      assert.equal(encode('a'.repeat(cap + 1), { ecl }).version, v + 1, `${ecl} v${v} +1`);
    }
  }
});

test('UTF-8 text is counted in bytes, not characters', () => {
  const qr = encode('é'.repeat(8), { ecl: 'L' }); // 16 bytes
  assert.equal(qr.byteLength, 16);
  assert.equal(qr.version, 1);
  assert.equal(encode('é'.repeat(9), { ecl: 'L' }).version, 2); // 18 bytes > 17
});

test('finder patterns sit in three corners', () => {
  const { modules, size } = encode('Northwind Studio', { ecl: 'M' });
  const finder = [
    '#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######',
  ];
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = 0; y < 7; y++) {
      const row = modules[oy + y].slice(ox, ox + 7).map((m) => (m ? '#' : '.')).join('');
      assert.equal(row, finder[y]);
    }
  }
  assert.equal(modules[size - 8][8], true, 'dark module');
});

// --- Round trip: an independent reader decodes what the encoder wrote ---------

const MASK_FNS = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

function isFunctionModule(version, x, y) {
  const size = version * 4 + 17;
  if (x <= 8 && y <= 8) return true;
  if (x >= size - 8 && y <= 8) return true;
  if (x <= 8 && y >= size - 8) return true;
  if (x === 6 || y === 6) return true;
  if (version >= 7 && ((x >= size - 11 && x <= size - 9 && y <= 5) || (y >= size - 11 && y <= size - 9 && x <= 5))) return true;
  const pos = alignmentPositions(version);
  const last = pos.length - 1;
  for (let a = 0; a < pos.length; a++) {
    for (let b = 0; b < pos.length; b++) {
      if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) continue;
      if (Math.abs(x - pos[a]) <= 2 && Math.abs(y - pos[b]) <= 2) return true;
    }
  }
  return false;
}

function readFormat(modules) {
  const size = modules.length;
  let first = 0;
  let second = 0;
  const firstCoords = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  firstCoords.forEach(([x, y], i) => { if (modules[y][x]) first |= 1 << i; });
  for (let i = 0; i < 8; i++) if (modules[8][size - 1 - i]) second |= 1 << i;
  for (let i = 8; i < 15; i++) if (modules[size - 15 + i][8]) second |= 1 << i;
  return { first, second };
}

function decode(qr) {
  const { modules, version, size } = qr;
  const { first, second } = readFormat(modules);
  assert.equal(first, second, 'both format copies agree');
  let ecl;
  let mask;
  for (const l of LEVELS) for (let m = 0; m < 8; m++) if (formatInfoBits(l, m) === first) { ecl = l; mask = m; }
  assert.ok(ecl, 'format bits decode');

  if (version >= 7) {
    const bits = versionInfoBits(version);
    for (let i = 0; i < 18; i++) {
      const want = ((bits >>> i) & 1) === 1;
      assert.equal(modules[Math.floor(i / 3)][size - 11 + (i % 3)], want, 'version block top-right');
      assert.equal(modules[size - 11 + (i % 3)][Math.floor(i / 3)], want, 'version block bottom-left');
    }
  }

  // Zigzag read, two columns at a time from the right, alternating up/down.
  const bits = [];
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col = 5;
    for (let k = 0; k < size; k++) {
      const y = upward ? size - 1 - k : k;
      for (const x of [col, col - 1]) {
        if (!isFunctionModule(version, x, y)) bits.push(modules[y][x] !== MASK_FNS[mask](y, x) ? 1 : 0);
      }
    }
    upward = !upward;
  }
  const raw = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) raw.push(parseInt(bits.slice(i, i + 8).join(''), 2));

  // De-interleave into blocks and check every block's error-correction bytes.
  const e = ECL[ecl].ordinal;
  const nb = NUM_ERROR_CORRECTION_BLOCKS[e][version];
  const eccLen = ECC_CODEWORDS_PER_BLOCK[e][version];
  const dataTotal = numDataCodewords(version, ecl);
  const shortData = Math.floor(dataTotal / nb);
  const numLong = dataTotal % nb;
  const lens = Array.from({ length: nb }, (_, i) => shortData + (i >= nb - numLong ? 1 : 0));
  const blocks = lens.map(() => ({ data: [], ecc: [] }));
  let p = 0;
  for (let i = 0; i < shortData + 1; i++) blocks.forEach((b, bi) => { if (i < lens[bi]) b.data.push(raw[p++]); });
  for (let i = 0; i < eccLen; i++) blocks.forEach((b) => b.ecc.push(raw[p++]));
  blocks.forEach((b, bi) => assert.deepEqual(rsEncode(b.data, eccLen), b.ecc, `block ${bi} ECC`));

  // Parse the byte-mode segment.
  const dataBits = blocks.flatMap((b) => b.data).flatMap((byte) => byte.toString(2).padStart(8, '0').split('').map(Number));
  const take = (n) => parseInt(dataBits.splice(0, n).join(''), 2);
  assert.equal(take(4), 0b0100, 'byte mode indicator');
  const count = take(version <= 9 ? 8 : 16);
  const bytes = Array.from({ length: count }, () => take(8));
  return { text: new TextDecoder().decode(new Uint8Array(bytes)), ecl, mask };
}

function pick(qr) { return { version: qr.version, size: qr.size }; }

test('round trip: decodes back to the same text at every level and mask', () => {
  const text = 'WIFI:T:WPA;S:Northwind Guest;P:coffee-2026;;';
  for (const ecl of LEVELS) {
    for (let mask = 0; mask < 8; mask++) {
      const qr = encode(text, { ecl, mask });
      assert.deepEqual(decode(qr), { text, ecl, mask });
    }
  }
});

test('round trip: every version 1-40 at every level', () => {
  for (let v = 1; v <= 40; v++) {
    for (const ecl of LEVELS) {
      const n = byteCapacity(v, ecl);
      const text = Array.from({ length: n }, (_, i) => String.fromCharCode(33 + ((i * 7 + v) % 90))).join('');
      const qr = encode(text, { ecl });
      assert.equal(qr.version, v);
      assert.equal(decode(qr).text, text, `v${v}-${ecl}`);
    }
  }
});

test('round trip: unicode, vCard line breaks and an empty string', () => {
  for (const text of ['Café 🙂 naïve', 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Sam Carter\r\nEND:VCARD', '']) {
    assert.equal(decode(encode(text, { ecl: 'Q' })).text, text);
  }
});

test('automatic mask picks one of 0-7 and the chosen mask is the lowest-penalty one', () => {
  const { penaltyScore } = globalThis.QR;
  const text = 'https://northwind.example/menu';
  const auto = encode(text, { ecl: 'M' });
  const scores = Array.from({ length: 8 }, (_, m) => penaltyScore(encode(text, { ecl: 'M', mask: m }).modules));
  assert.equal(auto.mask, scores.indexOf(Math.min(...scores)));
});

test('encoder rejects bad options and too much data', () => {
  assert.throws(() => encode('x', { ecl: 'Z' }), /L, M, Q or H/);
  assert.throws(() => encode('x', { mask: 8 }), /Mask must be 0 to 7/);
  assert.throws(() => encode('x', { minVersion: 41 }), /minVersion/);
  assert.throws(() => encode('x'.repeat(1274), { ecl: 'H' }), /Too much data: 1274 bytes, the most that fits at level H is 1273/);
  assert.equal(encode('x'.repeat(2953), { ecl: 'L' }).version, 40);
});

test('minVersion forces a larger symbol', () => {
  const qr = encode('Hi', { ecl: 'L', minVersion: 5 });
  assert.equal(qr.version, 5);
  assert.equal(decode(qr).text, 'Hi');
});

// --- Output --------------------------------------------------------------------

test('pixelLayout uses whole pixels per module and never exceeds the target', () => {
  assert.deepEqual(pixelLayout(25, 4, 512), { total: 33, scale: 15, pixels: 495 });
  assert.deepEqual(pixelLayout(21, 0, 10), { total: 21, scale: 1, pixels: 21 });
  assert.deepEqual(pixelLayout(177, 4, 1024), { total: 185, scale: 5, pixels: 925 });
});

test('SVG has the right viewBox, colours and one rectangle per dark run', () => {
  const qr = encode('Hello', { ecl: 'M' });
  const svg = toSvg(qr, { fg: '#0f766e', bg: '#fafafa', margin: 2, size: 250 });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 25 25" width="250" height="250"/);
  assert.match(svg, /<rect width="25" height="25" fill="#fafafa"\/>/);
  assert.match(svg, /fill="#0f766e"/);
  // Count dark modules drawn by the path vs the matrix.
  const drawn = [...svg.matchAll(/h(\d+)v1/g)].reduce((s, m) => s + Number(m[1]), 0);
  const dark = qr.modules.flat().filter(Boolean).length;
  assert.equal(drawn, dark);
  // Top-left finder row starts at the quiet-zone offset as a run of 7.
  assert.match(svg, /M2 2h7v1h-7z/);
});

test('SVG and margin validation', () => {
  const qr = encode('Hello');
  assert.throws(() => toSvg(qr, { fg: 'black' }), /hex code/);
  // Short and #-less codes are written out in full so every SVG viewer reads them.
  const svg = toSvg(qr, { fg: '000', bg: '#FFF' });
  assert.match(svg, /<rect [^>]*fill="#ffffff"\/>/);
  assert.match(svg, /<path [^>]*fill="#000000"\/>/);
  assert.throws(() => normaliseMargin(-1), /0 to 20/);
  assert.throws(() => normaliseMargin(2.5), /0 to 20/);
  assert.equal(normaliseMargin(''), 4);
  assert.equal(normaliseMargin('0'), 0);
});
