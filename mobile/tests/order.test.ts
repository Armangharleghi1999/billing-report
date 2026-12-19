import { landing, moved } from "@/lib/order";

describe("dragging a row", () => {
  const heights = [100, 100, 40, 100];

  it("stays put until it's past the middle of the next row", () => {
    expect([landing(heights, 0, 49), landing(heights, 0, 51)]).toEqual([0, 1]);
  });

  it("counts each row's own height, both ways", () => {
    expect([landing(heights, 0, 125), landing(heights, 3, -95)]).toEqual([2, 1]);
  });

  it("stops at the ends of the list", () => {
    expect([landing(heights, 1, 5000), landing(heights, 1, -5000)]).toEqual([3, 0]);
  });

  it("puts the row in its new place and keeps the rest in order", () => {
    expect([moved([1, 2, 3, 4], 3, 1), moved([1, 2, 3, 4], 0, 2)]).toEqual([[1, 4, 2, 3], [2, 3, 1, 4]]);
  });
});
