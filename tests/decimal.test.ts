import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { divRoundHalfUp, formatScaled, formatScaledMinimal, toScaled } from '../src/decimal.js';

describe('toScaled', () => {
  it('parses strings and numbers', () => {
    assert.equal(toScaled('12.5', 2), 1250n);
    assert.equal(toScaled(12.5, 2), 1250n);
    assert.equal(toScaled('3', 2), 300n);
    assert.equal(toScaled(' 0.10 ', 2), 10n);
    assert.equal(toScaled('7.250000', 2), 725n);
  });

  it('rejects too many decimals, negatives and non-numbers', () => {
    assert.equal(toScaled('1.005', 2), null);
    assert.equal(toScaled(-1, 2), null);
    assert.equal(toScaled('-1', 2), null);
    assert.equal(toScaled('1e3', 2), null);
    assert.equal(toScaled(1e-7, 6), null);
    assert.equal(toScaled(Number.NaN, 2), null);
    assert.equal(toScaled('abc', 2), null);
    assert.equal(toScaled(undefined, 2), null);
  });
});

describe('formatting', () => {
  it('formats with a fixed number of decimals', () => {
    assert.equal(formatScaled(115000n, 2), '1150.00');
    assert.equal(formatScaled(5n, 2), '0.05');
    assert.equal(formatScaled(0n, 2), '0.00');
  });

  it('formats quantities with the fewest decimals', () => {
    assert.equal(formatScaledMinimal(12_500_000n, 6), '12.5');
    assert.equal(formatScaledMinimal(3_000_000n, 6), '3');
    assert.equal(formatScaledMinimal(1n, 6), '0.000001');
  });
});

describe('divRoundHalfUp', () => {
  it('rounds half up', () => {
    // 136.50 SAR at 15% = 20.475 SAR -> 20.48 SAR (in halalas: 13650 * 1500 / 10000 = 2047.5 -> 2048)
    assert.equal(divRoundHalfUp(13650n * 1500n, 10000n), 2048n);
    assert.equal(divRoundHalfUp(13649n * 1500n, 10000n), 2047n);
    assert.equal(divRoundHalfUp(5n, 10n), 1n);
    assert.equal(divRoundHalfUp(4n, 10n), 0n);
  });
});
