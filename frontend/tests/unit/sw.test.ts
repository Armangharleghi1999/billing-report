import { describe, expect, it, vi } from "vitest";
import source from "../../pwa/sw.js?raw";

const HOME = "https://pots.example";

/** Runs the real service worker with a stand-in browser, and returns what it listens for. */
function start(files: string[], old: string[] = []) {
  const on: Record<string, (event: unknown) => void> = {};
  const cache = { addAll: vi.fn(async () => {}), match: vi.fn(async (f: string) => `kept ${f}`) };
  const caches = { open: vi.fn(async () => cache), keys: async () => old, delete: vi.fn(async () => true) };
  const self = {
    location: { origin: HOME },
    addEventListener: (name: string, fn: (event: unknown) => void) => (on[name] = fn),
    clients: { claim: async () => {} },
    skipWaiting: vi.fn(),
  };
  class FakeRequest {
    constructor(readonly url: string) {}
  }
  new Function("self", "caches", "Request", "VERSION", "FILES", source)(self, caches, FakeRequest, "v2", files);
  const ask = async (path: string, init: { method?: string; mode?: string } = {}) => {
    let answer: unknown = "left to the network";
    const url = path.startsWith("http") ? path : HOME + path;
    on.fetch({ request: { url, method: "GET", mode: "cors", ...init }, respondWith: (a: unknown) => (answer = a) });
    return answer;
  };
  return { on, self, caches, ask };
}

describe("the service worker", () => {
  const files = ["/index.html", "/assets/app.js"];

  it("never keeps or answers anything from the API", async () => {
    // Arrange
    const { ask } = start(files);
    // Act
    const answers = [await ask("/api/app/pots"), await ask("/api/auth/me"), await ask("/api/account/export", { mode: "navigate" })];
    // Assert
    expect(answers).toEqual(Array(3).fill("left to the network"));
  });

  it("opens every page from the one kept file", async () => {
    const { ask } = start(files);
    expect(await ask("/pots/3", { mode: "navigate" })).toBe("kept /index.html");
    expect(await ask("/assets/app.js")).toBe("kept /assets/app.js");
  });

  it("leaves writes, other websites and unknown files alone", async () => {
    const { ask } = start(files);
    expect(await ask("/assets/app.js", { method: "POST" })).toBe("left to the network");
    expect(await ask("https://other.example/assets/app.js")).toBe("left to the network");
    expect(await ask("/assets/old.js")).toBe("left to the network");
  });

  it("removes older versions once the new one is in use", async () => {
    // Arrange
    const { on, caches } = start(files, ["pots-v1", "pots-v2", "someone-elses"]);
    let work: Promise<unknown> = Promise.resolve();
    // Act
    on.activate({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
    // Assert
    expect(caches.delete.mock.calls).toEqual([["pots-v1"]]);
  });

  it("waits to be asked before taking over", () => {
    const { on, self } = start(files);
    on.message({ data: "something else" });
    expect(self.skipWaiting).not.toHaveBeenCalled();
    on.message({ data: "use-new-version" });
    expect(self.skipWaiting).toHaveBeenCalledOnce();
  });
});
