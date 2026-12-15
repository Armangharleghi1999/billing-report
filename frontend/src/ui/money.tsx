// Money as Banknote prints it: "£2,550" for whole budgets, "£603.48" otherwise, and a true
// minus sign ("−£2.80"). In serif figures the sign is set in the sans, since Bodoni's is a hairline.

const fmt2 = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });

export interface GbpOpts {
  whole?: boolean; // no pence
  plus?: boolean; // "+£24.00" for money in
}

export function gbp(value: number | string | null | undefined, opts: GbpOpts = {}): string {
  const v = Number(value ?? 0);
  const abs = Math.abs(v);
  const body = "£" + (opts.whole ? fmt0.format(Math.round(abs)) : fmt2.format(abs));
  const neg = Math.round(v * 100) < 0;
  return (neg ? "−" : opts.plus && Math.round(v * 100) > 0 ? "+" : "") + body;
}

/** A figure in the serif, with its sign in the sans. */
export function Fig({
  value,
  whole,
  plus,
  className = "",
  style,
  over,
}: GbpOpts & {
  value: number | string | null | undefined;
  className?: string;
  style?: React.CSSProperties;
  over?: boolean; // crimson when below zero
}) {
  const text = gbp(value, { whole, plus });
  const sign = text[0] === "−" || text[0] === "+" ? text[0] : "";
  const neg = sign === "−";
  return (
    <span className={`fig ${className}`} style={{ ...(over && neg ? { color: "var(--over)" } : {}), ...style }}>
      {sign && <span className="mn">{sign}</span>}
      {sign ? text.slice(1) : text}
    </span>
  );
}
