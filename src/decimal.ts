import type { Decimal } from './types.js';

const PLAIN_DECIMAL = /^\d+(?:\.\d+)?$/;

/** Converts a decimal to an integer scaled by 10^scale. Returns null when it is not a plain non-negative decimal or has too many decimals. */
export function toScaled(value: Decimal | undefined, scale: number): bigint | null {
  if (value === undefined || value === null) return null;
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    return null;
  }
  if (!PLAIN_DECIMAL.test(text)) return null;
  const [intPart = '0', rawFrac = ''] = text.split('.');
  const frac = rawFrac.replace(/0+$/, '');
  if (frac.length > scale) return null;
  return BigInt(intPart + frac.padEnd(scale, '0'));
}

/** Formats an integer scaled by 10^scale with exactly `scale` decimals. */
export function formatScaled(value: bigint, scale: number): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0');
  const int = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale);
  return `${negative ? '-' : ''}${int}${scale > 0 ? `.${frac}` : ''}`;
}

/** Formats a scaled integer with the fewest decimals needed (used for quantities). */
export function formatScaledMinimal(value: bigint, scale: number): string {
  const full = formatScaled(value, scale);
  return scale > 0 ? full.replace(/\.?0+$/, '') : full;
}

/** Divides two non-negative integers, rounding half up. */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export const MONEY_SCALE = 2;
export const QUANTITY_SCALE = 6;
export const RATE_SCALE = 2;
export const EXCHANGE_RATE_SCALE = 10;
