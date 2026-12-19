import { ago, dayShort, monthDays, monthLong, shiftMonth, ukTime } from "@/lib/dates";

describe("dates", () => {
  it("names days and months", () => {
    expect([dayShort("2026-12-07"), monthLong("2026-11"), shiftMonth("2026-01", -1)]).toEqual(["7 Dec", "November 2026", "2025-12"]);
    expect(monthDays("2028-02")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
  });

  it("reads the server's times as UK time, in winter and in summer", () => {
    expect(ukTime("2026-12-07T21:30:00.123")).toBe(Date.UTC(2026, 11, 7, 21, 30));
    expect(ukTime("2026-07-07T21:30:00")).toBe(Date.UTC(2026, 6, 7, 20, 30));
    // The clocks change at 1 am on 29 March 2026
    expect(ukTime("2026-03-29T00:59:00")).toBe(Date.UTC(2026, 2, 29, 0, 59));
    expect(ukTime("2026-03-29T02:00:00")).toBe(Date.UTC(2026, 2, 29, 1, 0));
    expect(ukTime(null)).toBeNull();
  });

  it("says how long ago in words", () => {
    const now = Date.UTC(2026, 11, 19, 12);
    const back = (minutes: number) => ago(now - minutes * 60_000, now);
    expect([0.2, 1, 59, 61, 60 * 30, 60 * 24 * 3].map(back)).toEqual([
      "just now", "1 minute ago", "59 minutes ago", "1 hour ago", "yesterday", "3 days ago",
    ]);
  });
});
