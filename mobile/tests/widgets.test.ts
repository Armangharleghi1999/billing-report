import { widgetFigures } from "@/lib/widgets";
import { pot, potsAnswer } from "./made-up";

describe("what the widgets say", () => {
  it("gives what's left in whole pounds, and the first four pots in their order", () => {
    const pots = [5, 1, 2, 3, 4].map((id) => pot(id, { remaining: "60.40" }));
    const f = widgetFigures(potsAnswer(pots, { total_budget: "500.00", total_remaining: "302.00" }));
    expect([f.left, f.of, f.day, f.over]).toEqual(["£302", "of £500", "Day 15 of 31", false]);
    expect(f.pots.map((p) => p.name)).toEqual(["Pot 5", "Pot 1", "Pot 2", "Pot 3"]);
  });

  it("marks a pot that's over, with its bar full", () => {
    const f = widgetFigures(potsAnswer([pot(1, { remaining: "-12.00" })]));
    expect(f.pots[0]).toMatchObject({ over: true, spent: 1 });
  });

  it("copes with a pot that has no budget", () => {
    const f = widgetFigures(potsAnswer([pot(1, { budget: "0", remaining: "0" }), pot(2, { budget: "0", remaining: "-5.00" })]));
    expect(f.pots.map((p) => p.spent)).toEqual([0, 1]);
  });
});
