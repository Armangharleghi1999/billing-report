import { describe, expect, it } from "vitest";
import { moveItem, slotAt, type Rect } from "../../src/ui/reorder";

describe("moveItem", () => {
  it("moves an item down and shifts the rest up", () => {
    // Arrange
    const ids = [1, 2, 3, 4, 5];
    // Act
    const out = moveItem(ids, 0, 3);
    // Assert
    expect(out).toEqual([2, 3, 4, 1, 5]);
  });

  it("moves an item up and shifts the rest down", () => {
    const ids = [1, 2, 3, 4, 5];
    const out = moveItem(ids, 4, 1);
    expect(out).toEqual([1, 5, 2, 3, 4]);
  });

  it("leaves the order alone when the item stays put", () => {
    const ids = [1, 2, 3];
    const out = moveItem(ids, 1, 1);
    expect(out).toEqual([1, 2, 3]);
  });

  it("keeps every id exactly once and does not change the input", () => {
    const ids = [7, 8, 9];
    const out = moveItem(ids, 2, 0);
    expect([...out].sort()).toEqual([7, 8, 9]);
    expect(ids).toEqual([7, 8, 9]);
  });

  it("clamps a target past the end to the last place", () => {
    const ids = [1, 2, 3];
    const out = moveItem(ids, 0, 10);
    expect(out).toEqual([2, 3, 1]);
  });
});

describe("slotAt", () => {
  // a 3-column grid of 100 x 50 slots, two rows
  const grid: Rect[] = [0, 1, 2, 3, 4, 5].map((i) => ({ left: (i % 3) * 110, top: Math.floor(i / 3) * 60, width: 100, height: 50 }));

  it("finds the slot that contains the point", () => {
    const slot = slotAt(grid, 230, 80);
    expect(slot).toBe(5);
  });

  it("falls back to the nearest slot in a gap", () => {
    const slot = slotAt(grid, 104, 20);
    expect(slot).toBe(0);
  });

  it("finds the nearest slot past the edge of a list", () => {
    const list: Rect[] = [0, 1, 2].map((i) => ({ left: 0, top: i * 200, width: 300, height: 190 }));
    const slot = slotAt(list, 150, 900);
    expect(slot).toBe(2);
  });
});
