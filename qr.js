// Pure QR code logic, shared by the browser and the tests.
// Written as a plain script that attaches to globalThis (no import/export) so it
// loads via a classic <script> tag on file:// and can still be imported by Node.
//
// Two parts:
//   1. Payload builders that turn form fields into the exact text a phone
//      understands (WiFi, vCard, WhatsApp, mailto:, tel:, links, text).
//   2. A QR encoder (ISO/IEC 18004): byte mode, versions 1-40, error
//      correction L/M/Q/H, automatic mask selection, plus SVG output.
(function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function clean(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function utf8(text) {
    return Array.from(new TextEncoder().encode(text));
  }

  // ---------------------------------------------------------------------------
  // Payload builders
  // ---------------------------------------------------------------------------

  // Accepts "example.com" or "https://example.com"; rejects anything that is not http(s).
  function buildUrl(fields) {
    const v = clean(fields && fields.url);
    if (!v) throw new RangeError('Enter a web address');
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
    let url;
    try { url = new URL(withScheme); } catch { throw new RangeError('That is not a valid web address'); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new RangeError('Web address must start with http:// or https://');
    if (!url.hostname.includes('.')) throw new RangeError('That is not a valid web address');
    return url.href;
  }

  function buildText(fields) {
    const v = fields && fields.text !== undefined && fields.text !== null ? String(fields.text) : '';
    if (!v.trim()) throw new RangeError('Enter some text');
    return v;
  }

  // WiFi network config understood by the iOS and Android cameras.
  // Special characters \ ; , : " are escaped with a backslash.
  function escapeWifi(value) {
    return String(value).replace(/([\\;,:"])/g, '\\$1');
  }

  const WIFI_SECURITY = ['WPA', 'WEP', 'nopass'];

  function buildWifi(fields) {
    const f = fields || {};
    const ssid = f.ssid === undefined || f.ssid === null ? '' : String(f.ssid);
    const password = f.password === undefined || f.password === null ? '' : String(f.password);
    const security = f.security || 'WPA';
    if (!WIFI_SECURITY.includes(security)) throw new RangeError('Security must be WPA, WEP or none');
    if (!ssid.trim()) throw new RangeError('Enter the network name');
    if (security === 'WPA' && (password.length < 8 || password.length > 63)) {
      throw new RangeError('WPA passwords are 8 to 63 characters');
    }
    if (security === 'WEP' && !password) throw new RangeError('Enter the WEP key');
    let out = `WIFI:T:${security};S:${escapeWifi(ssid)};`;
    if (security !== 'nopass') out += `P:${escapeWifi(password)};`;
    if (f.hidden === true || f.hidden === 'true') out += 'H:true;';
    return out + ';';
  }

  // vCard 3.0 (RFC 2426). Text values escape \ , ; and newlines.
  function escapeVcard(value) {
    return clean(value)
      .replace(/\\/g, '\\\\')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;')
      .replace(/\r\n|\r|\n/g, '\\n');
  }

  function normaliseEmail(value) {
    const v = clean(value);
    if (!v) return '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new RangeError('Email address is not valid');
    return v;
  }

  // Keeps digits and one leading +, e.g. "+44 20 7946 0958" -> "+442079460958".
  function normalisePhone(value) {
    const v = clean(value);
    if (!v) return '';
    if (/[a-z]/i.test(v)) throw new RangeError('Phone number can only contain digits, spaces and + ( ) - .');
    const plus = v.startsWith('+') ? '+' : '';
    const digits = v.replace(/\D/g, '');
    if (digits.length < 3 || digits.length > 15) throw new RangeError('Phone number should have 3 to 15 digits');
    return plus + digits;
  }

  function buildVcard(fields) {
    const f = fields || {};
    const first = clean(f.firstName);
    const last = clean(f.lastName);
    const org = clean(f.org);
    if (!first && !last && !org) throw new RangeError('Enter a name or a company');
    const fullName = [first, last].filter(Boolean).join(' ') || org;
    const phone = normalisePhone(f.phone);
    const email = normaliseEmail(f.email);
    const website = clean(f.website) ? buildUrl({ url: f.website }) : '';
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${escapeVcard(last)};${escapeVcard(first)};;;`,
      `FN:${escapeVcard(fullName)}`,
    ];
    if (org) lines.push(`ORG:${escapeVcard(org)}`);
    if (clean(f.title)) lines.push(`TITLE:${escapeVcard(f.title)}`);
    if (phone) lines.push(`TEL;TYPE=CELL:${phone}`);
    if (email) lines.push(`EMAIL;TYPE=INTERNET:${email}`);
    if (website) lines.push(`URL:${website}`);
    const adr = [f.street, f.city, f.region, f.postcode, f.country].map(escapeVcard);
    if (adr.some(Boolean)) lines.push(`ADR;TYPE=WORK:;;${adr.join(';')}`);
    if (clean(f.note)) lines.push(`NOTE:${escapeVcard(f.note)}`);
    lines.push('END:VCARD');
    return lines.join('\r\n');
  }

  // wa.me wants the full international number as digits only: no +, no 00, no spaces.
  function buildWhatsapp(fields) {
    const f = fields || {};
    const raw = clean(f.phone);
    if (!raw) throw new RangeError('Enter the WhatsApp number with country code');
    if (/[a-z]/i.test(raw)) throw new RangeError('Phone number can only contain digits, spaces and + ( ) - .');
    let digits = raw.replace(/\D/g, '');
    if (!raw.startsWith('+') && digits.startsWith('00')) digits = digits.slice(2);
    if (digits.length < 7 || digits.length > 15) throw new RangeError('Use the full international number, 7 to 15 digits');
    const message = f.message === undefined || f.message === null ? '' : String(f.message);
    return message.trim()
      ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
      : `https://wa.me/${digits}`;
  }

  // mailto: per RFC 6068. Spaces become %20, not +.
  function buildEmail(fields) {
    const f = fields || {};
    const to = normaliseEmail(f.to);
    if (!to) throw new RangeError('Enter an email address');
    const params = [];
    if (clean(f.subject)) params.push(`subject=${encodeURIComponent(clean(f.subject))}`);
    const body = f.body === undefined || f.body === null ? '' : String(f.body);
    if (body.trim()) params.push(`body=${encodeURIComponent(body.replace(/\r\n|\r|\n/g, '\r\n'))}`);
    return `mailto:${to}${params.length ? `?${params.join('&')}` : ''}`;
  }

  function buildPhone(fields) {
    const tel = normalisePhone(fields && fields.phone);
    if (!tel) throw new RangeError('Enter a phone number');
    return `tel:${tel}`;
  }

  const BUILDERS = {
    url: buildUrl, text: buildText, wifi: buildWifi, vcard: buildVcard,
    whatsapp: buildWhatsapp, email: buildEmail, phone: buildPhone,
  };

  function buildPayload(type, fields) {
    const fn = BUILDERS[type];
    if (!fn) throw new RangeError(`Unknown QR type: ${type}`);
    return fn(fields);
  }

  // ---------------------------------------------------------------------------
  // Colour contrast
  // ---------------------------------------------------------------------------

  // Accepts #rrggbb, #rgb, and either without the #, in any case.
  // Returns lowercase #rrggbb, e.g. "FFF" -> "#ffffff", "#1C2233" -> "#1c2233".
  function normaliseHex(hex) {
    const v = clean(hex);
    const digits = v.replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(digits)) return `#${digits.toLowerCase()}`;
    if (/^[0-9a-f]{3}$/i.test(digits)) return `#${digits.replace(/./g, '$&$&').toLowerCase()}`;
    throw new RangeError(`Colour must be a hex code like #1c2233 or #fff (got "${v}")`);
  }

  function parseHex(hex) {
    const v = normaliseHex(hex);
    return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
  }

  // WCAG relative luminance.
  function luminance(hex) {
    const [r, g, b] = parseHex(hex).map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(a, b) {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }

  // Scanners look for dark modules on a light background. Below about 3:1 many
  // phones fail; below 4.5:1 cheaper cameras and poor light start to struggle.
  function checkContrast(fg, bg) {
    const ratio = contrastRatio(fg, bg);
    const inverted = luminance(fg) > luminance(bg);
    let level = 'ok';
    if (ratio < 3) level = 'poor';
    else if (ratio < 4.5) level = 'low';
    return { ratio: Math.round(ratio * 100) / 100, level, inverted };
  }

  // ---------------------------------------------------------------------------
  // QR encoder
  // ---------------------------------------------------------------------------

  // Index 0 = L, 1 = M, 2 = Q, 3 = H. formatBits are the 2-bit values from the spec.
  const ECL = {
    L: { ordinal: 0, formatBits: 1, recovery: '7%' },
    M: { ordinal: 1, formatBits: 0, recovery: '15%' },
    Q: { ordinal: 2, formatBits: 3, recovery: '25%' },
    H: { ordinal: 3, formatBits: 2, recovery: '30%' },
  };

  // Error-correction codewords per block, by level then version (index 0 unused).
  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];

  // Number of error-correction blocks, by level then version (index 0 unused).
  const NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];

  function eclInfo(ecl) {
    const info = ECL[ecl];
    if (!info) throw new RangeError('Error correction must be L, M, Q or H');
    return info;
  }

  // Modules available for data + error correction after all function patterns.
  function numRawDataModules(version) {
    let result = (16 * version + 128) * version + 64;
    if (version >= 2) {
      const numAlign = Math.floor(version / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (version >= 7) result -= 36;
    }
    return result;
  }

  function numDataCodewords(version, ecl) {
    const e = eclInfo(ecl).ordinal;
    return Math.floor(numRawDataModules(version) / 8)
      - ECC_CODEWORDS_PER_BLOCK[e][version] * NUM_ERROR_CORRECTION_BLOCKS[e][version];
  }

  // Byte-mode character-count field is 8 bits for versions 1-9, 16 bits after.
  function countBits(version) {
    return version <= 9 ? 8 : 16;
  }

  // Largest number of bytes that fit in byte mode.
  function byteCapacity(version, ecl) {
    return Math.floor((numDataCodewords(version, ecl) * 8 - 4 - countBits(version)) / 8);
  }

  // --- Reed-Solomon over GF(256), polynomial x^8 + x^4 + x^3 + x^2 + 1 -------

  function gfMultiply(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xff;
  }

  function rsDivisor(degree) {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let r = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = gfMultiply(result[j], r);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      r = gfMultiply(r, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    const result = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      divisor.forEach((coef, i) => { result[i] ^= gfMultiply(coef, factor); });
    }
    return result;
  }

  function rsEncode(data, eccLength) {
    return rsRemainder(data, rsDivisor(eccLength));
  }

  // --- Building the codeword sequence -----------------------------------------

  function makeDataCodewords(bytes, version, ecl) {
    const capacityBits = numDataCodewords(version, ecl) * 8;
    const bits = [];
    const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
    push(0b0100, 4); // byte mode
    push(bytes.length, countBits(version));
    bytes.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacityBits - bits.length)); // terminator
    push(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) push(pad, 8);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    return out;
  }

  // Splits data into blocks, appends error correction, interleaves.
  function addEccAndInterleave(data, version, ecl) {
    const e = eclInfo(ecl).ordinal;
    const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[e][version];
    const blockEccLen = ECC_CODEWORDS_PER_BLOCK[e][version];
    const rawCodewords = Math.floor(numRawDataModules(version) / 8);
    const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
    const shortBlockLen = Math.floor(rawCodewords / numBlocks);
    const divisor = rsDivisor(blockEccLen);

    const blocks = [];
    for (let i = 0, k = 0; i < numBlocks; i++) {
      const dataLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
      const dat = data.slice(k, k + dataLen);
      k += dataLen;
      blocks.push({ data: dat, ecc: rsRemainder(dat, divisor) });
    }

    const result = [];
    const maxData = Math.max(...blocks.map((b) => b.data.length));
    for (let i = 0; i < maxData; i++) blocks.forEach((b) => { if (i < b.data.length) result.push(b.data[i]); });
    for (let i = 0; i < blockEccLen; i++) blocks.forEach((b) => result.push(b.ecc[i]));
    return result;
  }

  // --- Matrix ---------------------------------------------------------------

  function alignmentPositions(version) {
    if (version === 1) return [];
    const size = version * 4 + 17;
    const numAlign = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
    const result = [6];
    for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
    return result;
  }

  // 15-bit format information: 2 bits level + 3 bits mask, BCH(15,5), XOR 0x5412.
  function formatInfoBits(ecl, mask) {
    const data = (eclInfo(ecl).formatBits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  // 18-bit version information for versions 7 and up: BCH(18,6).
  function versionInfoBits(version) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (version << 12) | rem;
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];

  function createMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };

    // Timing patterns.
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }

    // Finder patterns with their light separators.
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || x >= size || y < 0 || y >= size) continue;
          const dist = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, dist !== 2 && dist !== 4);
        }
      }
    };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);

    // Alignment patterns, skipping the three that would overlap finders.
    const pos = alignmentPositions(version);
    const n = pos.length;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      }
    }

    // Reserve format areas (filled in later) and draw version info.
    drawFormat(modules, isFunction, 0, size);
    if (version >= 7) {
      const bits = versionInfoBits(version);
      for (let i = 0; i < 18; i++) {
        const dark = ((bits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        set(a, b, dark);
        set(b, a, dark);
      }
    }
    return { size, modules, isFunction };
  }

  function drawFormat(modules, isFunction, bits, size) {
    const set = (x, y, dark) => { modules[y][x] = dark; isFunction[y][x] = true; };
    const bit = (i) => ((bits >>> i) & 1) === 1;
    // Copy next to the top-left finder.
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    // Copy split between the top-right and bottom-left finders.
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true); // always-dark module
  }

  // Places codeword bits in the two-column zigzag, right to left.
  function placeCodewords(matrix, codewords) {
    const { size, modules, isFunction } = matrix;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // skip the vertical timing column
      const upward = ((right + 1) & 2) === 0;
      for (let vert = 0; vert < size; vert++) {
        const y = upward ? size - 1 - vert : vert;
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          if (isFunction[y][x]) continue;
          if (i < codewords.length * 8) {
            modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
            i++;
          }
          // Remainder bits stay light (false).
        }
      }
    }
  }

  function applyMask(matrix, mask) {
    const { size, modules, isFunction } = matrix;
    const fn = MASKS[mask];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!isFunction[y][x] && fn(x, y)) modules[y][x] = !modules[y][x];
      }
    }
  }

  // Penalty score from the four rules in the spec; lower is better.
  function penaltyScore(modules) {
    const size = modules.length;
    let score = 0;
    const get = (x, y) => modules[y][x];

    // Rule 1: runs of 5+ same-colour modules in a row or column.
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        let run = 1;
        for (let b = 1; b <= size; b++) {
          const same = b < size && (pass === 0 ? get(b, a) === get(b - 1, a) : get(a, b) === get(a, b - 1));
          if (same) { run++; continue; }
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks of one colour.
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = get(x, y);
        if (c === get(x + 1, y) && c === get(x, y + 1) && c === get(x + 1, y + 1)) score += 3;
      }
    }

    // Rule 3: finder-like 1:1:3:1:1 pattern with 4 light modules on one side.
    // Modules outside the symbol count as light (the quiet zone).
    const p1 = [true, false, true, true, true, false, true, false, false, false, false];
    const p2 = [false, false, false, false, true, false, true, true, true, false, true];
    const at = (pass, a, b) => (b < 0 || b >= size ? false : (pass === 0 ? get(b, a) : get(a, b)));
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        for (let b = -4; b < size; b++) {
          let m1 = true;
          let m2 = true;
          for (let k = 0; k < 11 && (m1 || m2); k++) {
            const v = at(pass, a, b + k);
            if (v !== p1[k]) m1 = false;
            if (v !== p2[k]) m2 = false;
          }
          if (m1) score += 40;
          if (m2) score += 40;
        }
      }
    }

    // Rule 4: balance of dark and light.
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (get(x, y)) dark++;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    score += Math.max(0, k) * 10;
    return score;
  }

  // Encodes text in byte mode (UTF-8). Picks the smallest version that fits,
  // and the mask with the lowest penalty unless options.mask is given.
  function encode(text, options = {}) {
    const ecl = options.ecl || 'M';
    eclInfo(ecl);
    const bytes = utf8(String(text === undefined || text === null ? '' : text));
    const minVersion = options.minVersion || 1;
    if (!Number.isInteger(minVersion) || minVersion < 1 || minVersion > 40) throw new RangeError('minVersion must be 1 to 40');

    let version = minVersion;
    while (version <= 40 && bytes.length > byteCapacity(version, ecl)) version++;
    if (version > 40) {
      throw new RangeError(`Too much data: ${bytes.length} bytes, the most that fits at level ${ecl} is ${byteCapacity(40, ecl)}`);
    }

    const codewords = addEccAndInterleave(makeDataCodewords(bytes, version, ecl), version, ecl);
    const base = createMatrix(version);
    placeCodewords(base, codewords);

    const tryMask = (mask) => {
      const m = {
        size: base.size,
        modules: base.modules.map((row) => row.slice()),
        isFunction: base.isFunction,
      };
      applyMask(m, mask);
      drawFormat(m.modules, m.isFunction.map((row) => row.slice()), formatInfoBits(ecl, mask), m.size);
      return m;
    };

    let mask = options.mask;
    let best;
    if (mask === undefined || mask === null || mask === 'auto') {
      let bestScore = Infinity;
      for (let i = 0; i < 8; i++) {
        const m = tryMask(i);
        const s = penaltyScore(m.modules);
        if (s < bestScore) { bestScore = s; best = m; mask = i; }
      }
    } else {
      if (!Number.isInteger(mask) || mask < 0 || mask > 7) throw new RangeError('Mask must be 0 to 7');
      best = tryMask(mask);
    }

    return { version, size: best.size, ecl, mask, byteLength: bytes.length, modules: best.modules };
  }

  // ---------------------------------------------------------------------------
  // Output
  // ---------------------------------------------------------------------------

  // Whole pixels per module so edges stay sharp: the largest scale that fits
  // inside the requested size (minimum 1).
  function pixelLayout(moduleCount, margin, targetPx) {
    const total = moduleCount + margin * 2;
    const scale = Math.max(1, Math.floor(targetPx / total));
    return { total, scale, pixels: total * scale };
  }

  function normaliseMargin(margin) {
    const m = margin === undefined || margin === null || margin === '' ? 4 : Number(margin);
    if (!Number.isInteger(m) || m < 0 || m > 20) throw new RangeError('Quiet zone must be a whole number from 0 to 20');
    return m;
  }

  // One <path>, horizontal runs merged, crisp at any zoom.
  function toSvg(qr, options = {}) {
    const fg = normaliseHex(options.fg || '#000000');
    const bg = normaliseHex(options.bg || '#ffffff');
    const margin = normaliseMargin(options.margin);
    const { total, pixels } = pixelLayout(qr.size, margin, options.size || 512);
    let d = '';
    qr.modules.forEach((row, y) => {
      for (let x = 0; x < qr.size; x++) {
        if (!row[x]) continue;
        let run = 1;
        while (x + run < qr.size && row[x + run]) run++;
        d += `M${x + margin} ${y + margin}h${run}v1h-${run}z`;
        x += run - 1;
      }
    });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pixels}" height="${pixels}" shape-rendering="crispEdges">`
      + `<rect width="${total}" height="${total}" fill="${bg}"/>`
      + `<path d="${d}" fill="${fg}"/></svg>`;
  }

  root.QR = {
    // payloads
    buildPayload, buildUrl, buildText, buildWifi, buildVcard, buildWhatsapp, buildEmail, buildPhone,
    escapeWifi, escapeVcard, normalisePhone,
    // colour
    normaliseHex, contrastRatio, checkContrast,
    // encoder
    encode, byteCapacity, numDataCodewords, numRawDataModules, rsEncode, formatInfoBits, versionInfoBits,
    alignmentPositions, penaltyScore, ECL, ECC_CODEWORDS_PER_BLOCK, NUM_ERROR_CORRECTION_BLOCKS,
    // output
    toSvg, pixelLayout, normaliseMargin,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
