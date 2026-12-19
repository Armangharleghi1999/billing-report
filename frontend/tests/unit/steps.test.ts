import { describe, expect, it } from "vitest";
import { progressOf, progressWords } from "../../src/components/setup/steps";
import { deviceFrom } from "../../src/pwa/install";

describe("Getting started", () => {
  it("has nothing done for an account with only starter pots", () => {
    // Arrange: five pots at £0, as the server sends them
    const account = { installed: false, budgets: ["0.00", "0.00", "0.00", "0.00", "0.00"], names: [], payments: 0 };
    // Act
    const progress = progressOf(account);
    // Assert
    expect(progress).toEqual({ installed: false, budgets: false, names: false, payments: false });
    expect(progressWords(progress)).toBe("0 of 4 done");
  });

  it("counts a step as done once the account has what it asks for", () => {
    const progress = progressOf({ installed: false, budgets: ["0.00", "250.00"], names: [], payments: 12 });
    expect(progressWords(progress)).toBe("2 of 4 done");
  });

  it("says when everything is done", () => {
    expect(progressWords(progressOf({ installed: true, budgets: [1], names: ["Sam Baker"], payments: 1 }))).toBe("All done");
  });
});

describe("the Home Screen step", () => {
  it("tells an iPad from a Mac", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15";
    expect([deviceFrom(mac, 0), deviceFrom(mac, 5)]).toEqual(["computer", "iphone"]);
  });

  it("knows phones apart", () => {
    expect(deviceFrom("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)", 5)).toBe("iphone");
    expect(deviceFrom("Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/140 Mobile", 5)).toBe("android");
  });
});
