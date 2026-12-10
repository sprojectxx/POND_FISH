/**
 * Pure-JS ISO/IEC 18004 QR Code Matrix Generator (Byte Mode, Error Correction Level L, Versions 1–14)
 * Zero native or external dependencies — renders scannable QR matrices inside React Native Views
 * and works cleanly inside headless Node test harnesses.
 */

// Alignment pattern center positions per QR Version (1..14)
const ALIGNMENT_POSITIONS = [
  [], // 0 unused
  [], // 1
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

// EC Level L RS Block specifications: [dataCodewordsTotal, ecPerBlock, [[numBlocks, dataPerBlock], ...]]
const RS_BLOCKS_L = {
  1:  [19,  7,  [[1, 19]]],
  2:  [34,  10, [[1, 34]]],
  3:  [55,  15, [[1, 55]]],
  4:  [80,  20, [[1, 80]]],
  5:  [108, 26, [[1, 108]]],
  6:  [136, 18, [[2, 68]]],
  7:  [156, 20, [[2, 78]]],
  8:  [194, 24, [[2, 97]]],
  9:  [232, 30, [[2, 116]]],
  10: [274, 18, [[2, 68], [2, 69]]],
  11: [324, 20, [[4, 81]]],
  12: [370, 24, [[2, 92], [2, 93]]],
  13: [428, 26, [[4, 107]]],
  14: [461, 30, [[3, 115], [1, 116]]],
};

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function polyMul(p1, p2) {
  const out = new Uint8Array(p1.length + p2.length - 1);
  for (let i = 0; i < p1.length; i++) {
    for (let j = 0; j < p2.length; j++) {
      out[i + j] ^= gfMul(p1[i], p2[j]);
    }
  }
  return out;
}

function getGeneratorPoly(ecCount) {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    gen = polyMul(gen, new Uint8Array([1, GF_EXP[i]]));
  }
  return gen;
}

function computeEcBytes(data, ecCount) {
  const gen = getGeneratorPoly(ecCount);
  const work = new Uint8Array(data.length + ecCount);
  work.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = work[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return work.slice(data.length);
}

function utf8ToBytes(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(++i);
      code = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

function encodeDataCodewords(bytes) {
  let version = 1;
  while (version <= 14) {
    const charCountBits = version <= 9 ? 8 : 16;
    const totalBitsCapacity = RS_BLOCKS_L[version][0] * 8;
    const requiredBits = 4 + charCountBits + bytes.length * 8;
    if (requiredBits <= totalBitsCapacity) break;
    version++;
  }
  if (version > 14) {
    throw new Error('QR payload exceeds supported length');
  }

  const [totalDataCodewords, ecPerBlock, groups] = RS_BLOCKS_L[version];
  const charCountBits = version <= 9 ? 8 : 16;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, charCountBits);
  for (const b of bytes) pushBits(b, 8);

  // Terminator up to 4 bits
  const maxBits = totalDataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    codewords.push(val);
  }

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalDataCodewords) {
    codewords.push(padBytes[padIdx++ % 2]);
  }

  // Split into RS blocks & interleave
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [count, size] of groups) {
    for (let b = 0; b < count; b++) {
      const slice = new Uint8Array(codewords.slice(offset, offset + size));
      offset += size;
      dataBlocks.push(slice);
      ecBlocks.push(computeEcBytes(slice, ecPerBlock));
    }
  }

  const interleaved = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      interleaved.push(blk[i]);
    }
  }

  return { version, codewords: interleaved };
}

function computeFormatBits(maskPattern) {
  // EC level L = 0b01
  const data = (0b01 << 3) | maskPattern;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function computeVersionBits(version) {
  let rem = version << 12;
  const poly = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function buildBaseMatrix(version) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val;
      reserved[r][c] = 1;
    }
  };

  const placeFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        if (top + r < 0 || top + r >= size || left + c < 0 || left + c >= size) continue;
        const inBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const isDark = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (inBorder || inCenter);
        setModule(top + r, left + c, isDark ? 1 : 0);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Alignment patterns
  const alignCoords = ALIGNMENT_POSITIONS[version];
  for (const r of alignCoords) {
    for (const c of alignCoords) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(r + dr, c + dc, isDark ? 1 : 0);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const val = i % 2 === 0 ? 1 : 0;
    if (!reserved[6][i]) setModule(6, i, val);
    if (!reserved[i][6]) setModule(i, 6, val);
  }

  // Dark module
  setModule(4 * version + 9, 8, 1);

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = 1;
    if (!reserved[i][8]) reserved[i][8] = 1;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    if (i < 7) reserved[size - 1 - i][8] = 1;
  }

  // Version info for v >= 7
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setModule(r, c, bit);
      setModule(c, r, bit);
    }
  }

  return { size, grid, reserved };
}

function writeFormatInfo(grid, size, maskPattern) {
  const fmt = computeFormatBits(maskPattern);
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> i) & 1;
    // Vertical
    if (i < 6) grid[i][8] = bit;
    else if (i < 8) grid[i + 1][8] = bit;
    else grid[size - 15 + i][8] = bit;

    // Horizontal
    if (i < 8) grid[8][size - 1 - i] = bit;
    else if (i < 9) grid[8][7] = bit;
    else grid[8][14 - i] = bit;
  }
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
  (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
  (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
];

function evaluatePenalty(grid, size) {
  let penalty = 0;

  // Rule 1: 5+ same-color consecutive modules in row/col
  for (let r = 0; r < size; r++) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < size; c++) {
      runRow = grid[r][c] === grid[r][c - 1] ? runRow + 1 : 1;
      if (runRow === 5) penalty += 3;
      else if (runRow > 5) penalty += 1;

      runCol = grid[c][r] === grid[c - 1][r] ? runCol + 1 : 1;
      if (runCol === 5) penalty += 3;
      else if (runCol > 5) penalty += 1;
    }
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  return penalty;
}

/**
 * Generates a boolean 2D matrix (`true` = dark module) for the given text payload.
 * @param {string} text
 * @returns {{ size: number, version: number, modules: boolean[][] } | null}
 */
function generateQrMatrix(text) {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  const bytes = utf8ToBytes(trimmed);
  const { version, codewords } = encodeDataCodewords(bytes);
  const { size, grid: baseGrid, reserved } = buildBaseMatrix(version);

  const bitStream = [];
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) bitStream.push((cw >> b) & 1);
  }

  // Place data bits zig-zag upward/downward right-to-left
  const placedGrid = baseGrid.map((row) => Int8Array.from(row));
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (c >= 0 && !reserved[row][c]) {
          placedGrid[row][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  let bestPenalty = Infinity;
  let bestGrid = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = placedGrid.map((row) => Int8Array.from(row));
    const maskFn = MASK_FNS[mask];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskFn(r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, size, mask);
    const penalty = evaluatePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = candidate;
    }
  }

  const modules = bestGrid.map((row) => Array.from(row, (v) => v === 1));
  return { size, version, modules };
}

module.exports = {
  generateQrMatrix,
};
