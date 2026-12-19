// Money in whole pence, so sums are always exact.

/** "12.50" → 1250 */
export function pence(value: string | number | null | undefined): number {
  return value == null ? 0 : Math.round(Number(value) * 100);
}

/** 1250 → "12.50", as the server writes it. */
export function toMoney(p: number): string {
  return (p / 100).toFixed(2);
}

function commas(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 123456 → "£1,234.56"; with a true minus sign below zero. */
export function gbp(p: number, opts: { whole?: boolean; plus?: boolean } = {}): string {
  const size = Math.abs(p);
  const body = opts.whole
    ? commas(Math.round(size / 100))
    : `${commas(Math.floor(size / 100))}.${String(size % 100).padStart(2, "0")}`;
  const sign = p < 0 && (!opts.whole || size >= 50) ? "−" : opts.plus && p > 0 ? "+" : "";
  return `${sign}£${body}`;
}

/** Budgets read better without ".00". */
export function gbpShort(p: number): string {
  return gbp(p, { whole: p % 100 === 0 });
}

/** What someone typed in an amount box, in pence; null if it isn't £0 or more, to the penny. */
export function typed(text: string): number | null {
  const t = text.trim().replace(/[£,\s]/g, "");
  return /^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(t) ? Math.round(Number(t) * 100) : null;
}

/** Percentages of an amount in pence; the last part takes any odd penny. */
export function shares(total: number, percents: number[]): number[] {
  let given = 0;
  return percents.map((percent, i) => {
    const part = i === percents.length - 1 ? total - given : Math.round((total * percent) / 100);
    given += part;
    return part;
  });
}
