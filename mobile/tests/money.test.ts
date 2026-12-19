import { gbp, gbpShort, pence, shares, toMoney, typed } from "@/lib/money";

describe("money", () => {
  it("reads the server's amounts as exact pence", () => {
    expect(["0.10", "1364.48", "0", "-2.80", null].map(pence)).toEqual([10, 136448, 0, -280, 0]);
    expect(toMoney(pence("0.10") + pence("0.20"))).toBe("0.30");
  });

  it("writes pounds the way Pots prints them", () => {
    expect(gbp(123456789)).toBe("£1,234,567.89");
    expect(gbp(-280)).toBe("−£2.80");
    expect(gbp(2400, { plus: true })).toBe("+£24.00");
    expect(gbp(123456, { whole: true })).toBe("£1,235");
    expect(gbp(-20, { whole: true })).toBe("£0");
    expect([gbpShort(255000), gbpShort(255050)]).toEqual(["£2,550", "£2,550.50"]);
  });

  it("takes an amount of £0 or more, to the penny, and nothing else", () => {
    expect(["12", "£1,200.5", ".5", " 0 "].map(typed)).toEqual([1200, 120050, 50, 0]);
    expect(["", "-1", "1.234", "abc", "1..2"].map(typed)).toEqual([null, null, null, null, null]);
  });

  it("shares a payment out so the parts always add up to it", () => {
    const parts = shares(1001, [33, 33, 34]);
    expect(parts).toEqual([330, 330, 341]);
  });
});
