const CHECK_DIGIT_WEIGHTS = [3, 5, 7, 13, 17, 19, 23, 29, 31];
/** The TINs that ZATCA uses in its samples and in its test system. Their check digit is wrong. */
const ZATCA_TEST_TINS: readonly string[] = ['3999999999', '3999999998'];

/**
 * Says whether a VAT number, or the TIN that it starts with, looks mistyped: the 10th digit does not fit the nine digits
 * before it. The number must have the right format.
 *
 * Saudi Arabia's sheet on tax numbers at the OECD says that this digit is a check digit, but not how it is worked out.
 * Mohamed Abdelbaky found the calculation from numbers that companies publish
 * (https://github.com/Mabdelbaky1-lab/saudi-vat-check).
 */
export function looksMistyped(number: string): boolean {
  if (ZATCA_TEST_TINS.includes(number.slice(0, 10))) return false;
  const sum = CHECK_DIGIT_WEIGHTS.reduce((total, weight, i) => total + weight * Number(number[i]), 0);
  return Number(number[9]) !== ((11 - (sum % 11)) % 11) % 10;
}

export const VAT_NUMBER_WARNING = 'FAWTARA-VAT-NUMBER';
export const MISTYPED_VAT_NUMBER = 'The VAT number looks mistyped: its check digit (the 10th digit) does not fit the others.';
export const MISTYPED_TIN = 'The TIN looks mistyped: its check digit (the last digit) does not fit the others.';
