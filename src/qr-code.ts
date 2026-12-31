/** Draws QR codes (ISO/IEC 18004), in byte mode and with the error correction levels L and M. */

export type QrLevel = 'L' | 'M';

/** Error correction codewords in each block, for the versions 1 to 40. */
const ECC_PER_BLOCK: Record<QrLevel, readonly number[]> = {
  L: [
    7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28,
  ],
};

/** Number of error correction blocks, for the versions 1 to 40. */
const BLOCKS: Record<QrLevel, readonly number[]> = {
  L: [
    1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24,
    25,
  ],
  M: [
    1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43,
    45, 47, 49,
  ],
};

const FORMAT_BITS: Record<QrLevel, number> = { L: 1, M: 0 };
const MAX_VERSION = 40;

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const alignmentCount = (version: number) => (version === 1 ? 0 : Math.floor(version / 7) + 2);

/** Modules left for data and error correction, after the function patterns. */
function dataModules(version: number): number {
  let count = (16 * version + 128) * version + 64;
  const aligned = alignmentCount(version);
  if (aligned > 0) count -= (25 * aligned - 10) * aligned - 55;
  return version >= 7 ? count - 36 : count;
}

function dataCodewords(version: number, level: QrLevel): number {
  return Math.floor(dataModules(version) / 8) - ECC_PER_BLOCK[level][version - 1]! * BLOCKS[level][version - 1]!;
}

/** Product in the field GF(2^8) with the polynomial 0x11d. */
function multiply(a: number, b: number): number {
  let product = 0;
  for (let i = 7; i >= 0; i--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> i) & 1) * a;
  }
  return product;
}

/** The generator polynomial, without its leading 1. */
function generator(degree: number): number[] {
  const result = Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = multiply(root, 2);
  }
  return result;
}

function errorCorrection(data: Uint8Array, divisor: number[]): number[] {
  const remainder = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift()!;
    remainder.push(0);
    divisor.forEach((coefficient, i) => (remainder[i]! ^= multiply(coefficient, factor)));
  }
  return remainder;
}

/** The text as data codewords: mode, length, bytes, end and padding. */
function encodeData(bytes: Uint8Array, version: number, level: QrLevel): Uint8Array {
  const capacity = dataCodewords(version, level);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, lengthBits(version));
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const result = new Uint8Array(capacity);
  bits.forEach((bit, i) => (result[i >>> 3]! |= bit << (7 - (i & 7))));
  for (let i = bits.length / 8, pad = 0xec; i < capacity; i++, pad ^= 0xec ^ 0x11) result[i] = pad;
  return result;
}

const lengthBits = (version: number) => (version < 10 ? 8 : 16);

/** Splits the data into blocks, adds the error correction to each, and interleaves them. */
function interleave(data: Uint8Array, version: number, level: QrLevel): number[] {
  const blockCount = BLOCKS[level][version - 1]!;
  const eccLength = ECC_PER_BLOCK[level][version - 1]!;
  const total = Math.floor(dataModules(version) / 8);
  const shortBlocks = blockCount - (total % blockCount);
  const shortLength = Math.floor(total / blockCount) - eccLength;
  const divisor = generator(eccLength);
  const blocks: Array<{ data: Uint8Array; ecc: number[] }> = [];
  for (let i = 0, offset = 0; i < blockCount; i++) {
    const length = shortLength + (i < shortBlocks ? 0 : 1);
    const part = data.subarray(offset, offset + length);
    blocks.push({ data: part, ecc: errorCorrection(part, divisor) });
    offset += length;
  }
  const result: number[] = [];
  for (let i = 0; i <= shortLength; i++) for (const block of blocks) if (i < block.data.length) result.push(block.data[i]!);
  for (let i = 0; i < eccLength; i++) for (const block of blocks) result.push(block.ecc[i]!);
  return result;
}

/** A square of modules. `reserved` marks the function patterns, which hold no data and are not masked. */
class Matrix {
  readonly size: number;
  readonly dark: Uint8Array;
  readonly reserved: Uint8Array;

  constructor(size: number) {
    this.size = size;
    this.dark = new Uint8Array(size * size);
    this.reserved = new Uint8Array(size * size);
  }

  get(x: number, y: number): boolean {
    return this.dark[y * this.size + x] === 1;
  }

  setFunction(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.dark[y * this.size + x] = dark ? 1 : 0;
    this.reserved[y * this.size + x] = 1;
  }
}

function alignmentPositions(version: number, size: number): number[] {
  const count = alignmentCount(version);
  if (count === 0) return [];
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  return [6, ...Array.from({ length: count - 1 }, (_, i) => size - 7 - (count - 2 - i) * step)];
}

function drawFunctionPatterns(matrix: Matrix, version: number): void {
  const { size } = matrix;
  for (let i = 0; i < size; i++) {
    matrix.setFunction(6, i, i % 2 === 0);
    matrix.setFunction(i, 6, i % 2 === 0);
  }
  const rings = (cx: number, cy: number, radius: number, light: readonly number[]) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        matrix.setFunction(cx + dx, cy + dy, !light.includes(Math.max(Math.abs(dx), Math.abs(dy))));
      }
    }
  };
  // The three finder patterns, each with its light border.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) rings(cx, cy, 4, [2, 4]);
  const positions = alignmentPositions(version, size);
  const last = positions.length - 1;
  positions.forEach((cx, i) =>
    positions.forEach((cy, j) => {
      const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
      if (!onFinder) rings(cx, cy, 2, [1]);
    }),
  );
  if (version >= 7) {
    let remainder = version;
    for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    const bits = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const near = Math.floor(i / 3);
      const far = size - 11 + (i % 3);
      matrix.setFunction(far, near, dark);
      matrix.setFunction(near, far, dark);
    }
  }
}

/** Writes the level and the mask twice, next to the finder patterns. */
function drawFormat(matrix: Matrix, level: QrLevel, mask: number): void {
  const { size } = matrix;
  const data = (FORMAT_BITS[level] << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((data << 10) | remainder) ^ 0x5412;
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) matrix.setFunction(8, i, bit(i));
  matrix.setFunction(8, 7, bit(6));
  matrix.setFunction(8, 8, bit(7));
  matrix.setFunction(7, 8, bit(8));
  for (let i = 9; i < 15; i++) matrix.setFunction(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) matrix.setFunction(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) matrix.setFunction(8, size - 15 + i, bit(i));
  matrix.setFunction(8, size - 8, true);
}

/** Places the codewords in columns of two modules, from the right, going up and down in turns. */
function drawCodewords(matrix: Matrix, codewords: number[]): void {
  const { size } = matrix;
  let i = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        const index = y * size + x;
        if (matrix.reserved[index]) continue;
        // What is left over at the end stays light.
        if (i < codewords.length * 8) matrix.dark[index] = (codewords[i >>> 3]! >>> (7 - (i & 7))) & 1;
        i++;
      }
    }
    upward = !upward;
  }
}

function applyMask(matrix: Matrix, mask: number): void {
  const inverted = MASKS[mask]!;
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      const index = y * matrix.size + x;
      if (!matrix.reserved[index] && inverted(x, y)) matrix.dark[index]! ^= 1;
    }
  }
}

/** How hard the code is to scan, by the four rules of the standard. The mask with the lowest value is used. */
function penalty(matrix: Matrix): number {
  const { size } = matrix;
  let result = 0;
  for (const get of [(a: number, b: number) => matrix.get(b, a), (a: number, b: number) => matrix.get(a, b)]) {
    for (let a = 0; a < size; a++) {
      let line = '';
      for (let b = 0; b < size; b++) line += get(a, b) ? '1' : '0';
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) result += run.length - 2;
      // The edge of the code is light too, so the pattern also counts there.
      for (const _ of `0000${line}0000`.matchAll(/(?=00001011101|10111010000)/g)) result += 40;
    }
  }
  let dark = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const color = matrix.get(x, y);
      if (color) dark++;
      if (x + 1 < size && y + 1 < size && color === matrix.get(x + 1, y) && color === matrix.get(x, y + 1) && color === matrix.get(x + 1, y + 1)) {
        result += 3;
      }
    }
  }
  return result + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

export interface QrMatrix {
  /** Modules on each side, without the light border. */
  size: number;
  /** True for a dark module. */
  get(x: number, y: number): boolean;
}

/** The smallest QR code that holds the text. Tests can choose the mask. */
export function qrMatrix(content: string, level: QrLevel = 'M', chosenMask?: number): QrMatrix {
  if (!(level in FORMAT_BITS)) throw new RangeError('The error correction level must be "L" or "M".');
  const bytes = new TextEncoder().encode(content);
  let version = 1;
  while (version <= MAX_VERSION && 4 + lengthBits(version) + bytes.length * 8 > dataCodewords(version, level) * 8) version++;
  if (version > MAX_VERSION) throw new RangeError(`${bytes.length} bytes are too many for a QR code.`);

  const matrix = new Matrix(version * 4 + 17);
  drawFunctionPatterns(matrix, version);
  drawFormat(matrix, level, 0);
  drawCodewords(matrix, interleave(encodeData(bytes, version, level), version, level));

  let best = chosenMask ?? 0;
  if (chosenMask === undefined) {
    let lowest = Infinity;
    for (let mask = 0; mask < MASKS.length; mask++) {
      applyMask(matrix, mask);
      drawFormat(matrix, level, mask);
      const value = penalty(matrix);
      if (value < lowest) [lowest, best] = [value, mask];
      applyMask(matrix, mask);
    }
  }
  applyMask(matrix, best);
  drawFormat(matrix, level, best);
  return matrix;
}

export interface QrSvgOptions {
  /** Width and height of the picture with its light border, as a CSS length such as "35mm". Left out: as large as its container. */
  size?: string;
  /**
   * Error correction: "M" (the default) still scans with about 15% of the code damaged, "L" with about 7%. "L" has
   * larger squares in the same space, which helps on small paper.
   */
  level?: QrLevel;
}

/** Light border that scanners need, in modules. */
const QUIET_ZONE = 4;

/**
 * Draws a QR code as an SVG picture, for example the `qr` of a signed invoice. The picture has the light border that
 * scanners need.
 */
export function qrSvg(content: string, options: QrSvgOptions = {}): string {
  const { size = '100%', level } = options;
  if (!/^\d+(?:\.\d+)?(?:mm|cm|in|pt|px|%)?$/.test(size)) throw new RangeError('The size must be a CSS length, such as "35mm".');
  const matrix = qrMatrix(content, level);
  const side = matrix.size + 2 * QUIET_ZONE;
  let path = '';
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (!matrix.get(x, y)) continue;
      const start = x;
      while (x + 1 < matrix.size && matrix.get(x + 1, y)) x++;
      const width = x - start + 1;
      path += `M${start + QUIET_ZONE} ${y + QUIET_ZONE}h${width}v1h-${width}z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">` +
    `<path fill="#fff" d="M0 0h${side}v${side}H0z"/><path fill="#000" d="${path}"/></svg>`
  );
}
