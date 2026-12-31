import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qrMatrix, qrSvg, type QrLevel, type QrMatrix } from '../src/qr-code.js';

/**
 * The longest text of each size, from version 1 to 40, and the first digits of the SHA-256 of its code. Another encoder,
 * qrcode-terminal 0.12.0, drew the same 80 codes.
 */
const CODES: Record<QrLevel, ReadonlyArray<readonly [length: number, digest: string]>> = {
  L: [
    [17, '9fc9a34af6ef'], [32, 'ac01b26888f8'], [53, '46738693b21c'], [78, 'a8f54f15d387'], [106, '25f86d3069dd'], [134, 'a8cb91eb6d8c'],
    [154, '93a6de71ef73'], [192, '469b24611f33'], [230, '2e70a3c9f4c2'], [271, '15df020ee9ff'], [321, 'f2bb9f8a163d'],
    [367, '5b85e1576b9d'], [425, '8ab167e0e996'], [458, '0f685c993e25'], [520, '265be33d7fcd'], [586, '16b0228de57a'],
    [644, '0b9c93f6e60c'], [718, '616bb5573d32'], [792, '0ea3e6fef870'], [858, 'a386861ef129'], [929, '50f3ef6f84d0'],
    [1003, '7c88142518fc'], [1091, '78387ba33afe'], [1171, 'bcf232858ce3'], [1273, 'd2b4ae35dfa6'], [1367, 'c8589f9aa6a0'],
    [1465, 'dd5b812efac2'], [1528, '1d23c4a230dd'], [1628, '14e9d9c3eef4'], [1732, '58ba27b835bf'], [1840, 'e822054adf95'],
    [1952, '63ca7fc5af2c'], [2068, '44c559b6fbca'], [2188, 'c1ed3b34dad2'], [2303, 'e8193efbefe0'], [2431, 'b744507a1326'],
    [2563, 'af79aee44ac9'], [2699, '6a12acfd0c55'], [2809, '3c901a786c85'], [2953, 'ea065418ed7d'],
  ],
  M: [
    [14, '9a6d41ce2b9f'], [26, '5cbf8c200634'], [42, '17bf22e5412f'], [62, 'a07be4b20d66'], [84, 'b2398c174b07'], [106, '0c89ada26d2f'],
    [122, '7b53b36a9e18'], [152, 'cd7ab9b61db4'], [180, '822ccb332890'], [213, '4ea6ef5d548b'], [251, '83da45c78d22'],
    [287, '223a5d0f5581'], [331, 'dd90215fe9e7'], [362, '83386acfea9e'], [412, 'b616ae85f00b'], [450, 'd058b74f6063'],
    [504, '7340a7bd0f74'], [560, '1c1b8e6d22c9'], [624, '3a344f03b6ef'], [666, '61db681fce55'], [711, 'b7f69018e360'],
    [779, '82b1a09dbd83'], [857, '2d3b42d87eb5'], [911, '5c09edc3e2c6'], [997, 'afcd97ef83a5'], [1059, '217024190b51'],
    [1125, 'd693d6a2dffa'], [1190, 'cff984cfb628'], [1264, 'c35b76da40b3'], [1370, '045d7068e6e3'], [1452, 'cff99b76303b'],
    [1538, '383bacabc9e4'], [1628, '3a3224d5da3a'], [1722, 'a628d44cc3a6'], [1809, 'c61905b6b808'], [1911, 'daba4ce3d59c'],
    [1989, 'f0d501d26300'], [2099, 'd18bc5f8c448'], [2213, '177fc5978e18'], [2331, '7baa34244cb9'],
  ],
};

const textOf = (length: number, version: number) =>
  Array.from({ length }, (_, i) => String.fromCharCode(33 + ((i * 7919 + version) % 94))).join('');

const bitsOf = (matrix: QrMatrix) => {
  let bits = '';
  for (let y = 0; y < matrix.size; y++) for (let x = 0; x < matrix.size; x++) bits += matrix.get(x, y) ? '1' : '0';
  return bits;
};

describe('qrMatrix', () => {
  for (const level of ['L', 'M'] as const) {
    it(`draws all 40 sizes of level ${level}`, () => {
      CODES[level].forEach(([length, digest], i) => {
        const version = i + 1;
        const matrix = qrMatrix(textOf(length, version), level, version % 8);
        assert.equal(matrix.size, version * 4 + 17, `size of version ${version}`);
        assert.equal(createHash('sha256').update(bitsOf(matrix)).digest('hex').slice(0, 12), digest, `version ${version}`);
      });
    });

    it(`takes the next size for one more character at level ${level}`, () => {
      CODES[level].slice(0, -1).forEach(([length], i) => assert.equal(qrMatrix('a'.repeat(length + 1), level, 0).size, (i + 2) * 4 + 17));
      const [longest] = CODES[level].at(-1)!;
      assert.throws(() => qrMatrix('a'.repeat(longest + 1), level), /too many for a QR code/);
    });
  }

  it('chooses the mask that is the easiest to scan', () => {
    // The value of each mask, worked out again with the four rules of ISO/IEC 18004 (7.8.3).
    const value = (matrix: QrMatrix) => {
      const rows = bitsOf(matrix).match(new RegExp(`.{${matrix.size}}`, 'g'))!;
      const columns = rows.map((_, x) => rows.map((row) => row[x]).join(''));
      let total = 0;
      for (const line of [...rows, ...columns]) {
        for (const run of line.match(/(.)\1*/g)!) if (run.length >= 5) total += 3 + run.length - 5;
        const padded = `0000${line}0000`;
        for (let i = 0; i + 11 <= padded.length; i++) if (['00001011101', '10111010000'].includes(padded.slice(i, i + 11))) total += 40;
      }
      for (let y = 1; y < rows.length; y++) {
        for (let x = 1; x < rows.length; x++) {
          if (new Set([rows[y]![x], rows[y - 1]![x], rows[y]![x - 1], rows[y - 1]![x - 1]]).size === 1) total += 3;
        }
      }
      const share = (rows.join('').replaceAll('0', '').length / matrix.size ** 2) * 100;
      return total + Math.floor(Math.abs(share - 50) / 5) * 10;
    };
    for (const text of ['fawtara', textOf(120, 3), textOf(480, 5)]) {
      const masks = Array.from({ length: 8 }, (_, mask) => qrMatrix(text, 'M', mask));
      const lowest = Math.min(...masks.map(value));
      assert.equal(bitsOf(qrMatrix(text)), bitsOf(masks.find((m) => value(m) === lowest)!));
    }
  });
});

describe('qrSvg', () => {
  it('draws every dark square, inside a light border of 4', () => {
    const matrix = qrMatrix('fawtara');
    const svg = qrSvg('fawtara');
    const side = matrix.size + 8;
    assert.match(svg, new RegExp(`^<svg [^>]*viewBox="0 0 ${side} ${side}"[^>]*><path fill="#fff" d="M0 0h${side}v${side}H0z"/>`));
    const drawn = Array.from({ length: matrix.size ** 2 }, () => '0');
    for (const [, x, y, width] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) {
      for (let i = 0; i < Number(width); i++) drawn[(Number(y) - 4) * matrix.size + Number(x) - 4 + i] = '1';
    }
    assert.equal(drawn.join(''), bitsOf(matrix));
  });

  it('has the size and the error correction that you ask for', () => {
    assert.match(qrSvg('fawtara'), /width="100%" height="100%"/);
    assert.match(qrSvg('fawtara', { size: '35mm' }), /width="35mm" height="35mm"/);
    assert.throws(() => qrSvg('fawtara', { size: '1" onload="alert(1)' }), RangeError);
    const text = 'a'.repeat(500);
    assert.ok(qrSvg(text, { level: 'L' }).length < qrSvg(text).length);
    assert.throws(() => qrSvg(text, { level: 'X' as QrLevel }), /"L" or "M"/);
  });
});
