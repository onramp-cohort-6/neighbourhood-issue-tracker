/**
 * NUMBER GROUNDING
 *
 * A model that writes about figures can write a figure nobody gave it. This finds
 * every number in a text and says which ones are not in the list of figures that
 * were supplied. The digest is refused when one is found.
 *
 * What it reads as a number: runs of digits, in Western (0-9), Arabic-Indic (٠-٩)
 * or Persian (۰-۹) digits, with `.` `,` `٫` `٬` or a no-break space between groups.
 * A percent sign is not part of the number: "20%" is the number 20.
 *
 * What it cannot see: a number written in words ("twenty"). The prompt asks for
 * digits; a figure smuggled in as a word passes this check.
 */

/** Digits of the Arabic-Indic and Persian sets, and their separators, as Western ones. */
export function westernDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\u066b/g, '.') // Arabic decimal separator
    .replace(/\u066c/g, ','); // Arabic thousands separator
}

/**
 * What a run of digits and separators can mean. "1,250" is 1250 in English and 1.25
 * in French, and nothing in the text says which, so both readings are kept: the
 * number is accepted when either was supplied.
 */
function readings(token: string): number[][] {
  const groups = token.split(/[.,]/);
  if (groups.length === 1) return [[Number(token)]];
  const [whole, ...rest] = groups as [string, ...string[]];
  const thousands = whole.length <= 3 && rest.every((group) => group.length === 3);
  const asThousands = [Number(groups.join(''))];
  if (rest.length === 1) {
    const asDecimal = [Number(`${whole}.${rest[0]}`)];
    return thousands ? [asThousands, asDecimal] : [asDecimal];
  }
  // Several separators: a large number ("1,250,000"), or digits that merely sit
  // together, like a date ("14.12.2026"), where each part must be known by itself.
  return thousands ? [asThousands] : [groups.map(Number)];
}

const NUMBER = /\d+(?:[.,]\d+)*/g;

/**
 * Every value the numbers written in `text` could stand for. Used to accept, in a
 * generated text, the numbers of a name that was supplied ("Route 51", "Sector 3").
 */
export function numbersIn(text: string): number[] {
  return (westernDigits(text).match(NUMBER) ?? []).flatMap((token) => readings(token).flat());
}

/**
 * The numbers in `text` that are not among `allowed`, as they were written.
 * `ignore` lists exact strings to skip first, such as reference codes, which contain
 * digits and are not figures.
 */
export function ungroundedNumbers(
  text: string,
  allowed: readonly number[],
  ignore: readonly string[] = [],
): string[] {
  let remaining = westernDigits(text);
  for (const skipped of ignore) remaining = remaining.split(skipped).join(' ');
  // French typography groups thousands with a no-break space: "1 250".
  remaining = remaining.replace(/(\d)[\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');

  const known = (value: number) => allowed.some((figure) => Math.abs(figure - value) < 1e-9);
  const tokens = remaining.match(NUMBER) ?? [];
  return tokens.filter((token) => !readings(token).some((reading) => reading.every(known)));
}
