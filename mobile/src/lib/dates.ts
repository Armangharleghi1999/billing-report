// The server sends days ("2026-12-07") and naive UK times ("2026-12-07T21:30:00.12").

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const two = (n: number) => String(n).padStart(2, "0");
const at = (ym: string) => Number(ym.slice(5, 7)) - 1;

/** "2026-11" → "Nov" */
export const monthShort = (ym: string) => SHORT[at(ym)] ?? ym;
/** "2026-11" → "November" */
export const monthName = (ym: string) => LONG[at(ym)] ?? ym;
/** "2026-11" → "November 2026" */
export const monthLong = (ym: string) => `${monthName(ym)} ${ym.slice(0, 4)}`;
/** "2026-12-07" → "7 Dec" */
export const dayShort = (iso: string) => `${Number(iso.slice(8, 10))} ${monthShort(iso)}`;
/** "2026-12-07" → "7 December 2026" */
export const dayLong = (iso: string) => `${Number(iso.slice(8, 10))} ${monthLong(iso)}`;

export const isoDay = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const isoMonth = (d: Date) => isoDay(d).slice(0, 7);

export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return isoMonth(new Date(y, m - 1 + by, 1));
}

/** "2026-11" → its first and last day. */
export function monthDays(ym: string): { start: string; end: string } {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return { start: `${ym}-01`, end: `${ym}-${two(new Date(y, m, 0).getDate())}` };
}

/** Minutes the UK's clocks are ahead of UTC at a UK wall-clock time. */
function ukOffset(y: number, m: number, d: number, h: number): number {
  const lastSunday = (month: number) => {
    const last = new Date(Date.UTC(y, month + 1, 0));
    return last.getUTCDate() - last.getUTCDay();
  };
  const now = Date.UTC(y, m, d, h);
  const starts = Date.UTC(y, 2, lastSunday(2), 1);
  const ends = Date.UTC(y, 9, lastSunday(9), 2);
  return now >= starts && now < ends ? 60 : 0;
}

/** One of the server's times as a moment, wherever the phone is. */
export function ukTime(text: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d))?/.exec(text ?? "");
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, s) - ukOffset(y, mo - 1, d, h) * 60_000;
}

/** "just now", "12 minutes ago", "yesterday", "3 Dec" */
export function ago(then: number, now = Date.now()): string {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  return days < 7 ? `${days} days ago` : dayShort(isoDay(new Date(then)));
}
