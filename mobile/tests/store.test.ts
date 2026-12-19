import { NoConnection, Refused, serverAddress } from "@/lib/api";
import { memoryShelf } from "@/lib/shelf";
import { Store } from "@/lib/store";
import type { PotsAnswer } from "@/lib/types";
import { pot, potsAnswer, review } from "./made-up";

/** A made-up server that can be switched off, and refuse things. */
function madeUpServer() {
  const s = {
    down: false,
    refuse: null as Refused | null,
    pots: potsAnswer(),
    asked: [] as string[],
    call: (async (url: string, opts: { method?: string; body?: any } = {}) => {
      const path = url.replace("https://pots.example/api/app", "");
      s.asked.push(`${opts.method ?? "GET"} ${path}`);
      if (s.down) throw new NoConnection();
      if (opts.method && opts.method !== "GET") {
        if (s.refuse) throw s.refuse;
        if (path === "/pots") {
          for (const b of opts.body.budgets) {
            const changed = { budget: b.monthly_budget, remaining: "from the server" };
            s.pots = { ...s.pots, pots: s.pots.pots.map((p) => (p.id === b.pot_id ? { ...p, ...changed } : p)) };
          }
        }
        return s.pots;
      }
      if (path === "/pots") return s.pots;
      if (path === "/review") return review();
      return [];
    }) as any,
  };
  return s;
}

const opened: Store[] = [];
function open(server: ReturnType<typeof madeUpServer>, shelf = memoryShelf(), refused: string[] = []): Store {
  const store = new Store(
    shelf,
    { url: "https://pots.example", token: "made-up" },
    { call: server.call, onRefused: (m) => refused.push(m) }
  );
  opened.push(store);
  return store;
}
afterEach(() => opened.splice(0).forEach((s) => s.close()));

const budget = (amount: string) => ({ kind: "budgets" as const, budgets: [{ pot_id: 1, monthly_budget: amount }] });
const first = (s: Store) => s.read<PotsAnswer>("/pots")!.pots[0]!;

describe("when the server is down", () => {
  it("opens with the last good answer and says the connection has gone", async () => {
    // Arrange: one good visit, then the server stops
    const server = madeUpServer();
    const shelf = memoryShelf();
    const before = open(server, shelf);
    await before.sync();
    before.close();
    server.down = true;

    // Act: the app opens again
    const store = open(server, shelf);
    const atOnce = first(store).name;
    await store.sync();

    // Assert
    expect([atOnce, first(store).name]).toEqual(["Pot 1", "Pot 1"]);
    expect(store.status).toMatchObject({ connected: false, signedOut: false });
    expect(store.status.freshAt).not.toBeNull();
    expect(store.read("/pots/2/items?month=2026-12")).toEqual([]);
  });

  it("draws a change at once, keeps it, and sends it when the server is back", async () => {
    // Arrange
    const server = madeUpServer();
    const shelf = memoryShelf();
    const before = open(server, shelf);
    await before.sync();
    server.down = true;

    // Act: change a budget with no server, close the app, and open it again
    const outcome = await before.change(budget("30.00"));
    const drawn = first(before).remaining;
    before.close();
    const later = open(server, shelf);
    const still = first(later).remaining;
    server.down = false;
    server.asked = [];
    await later.sync();

    // Assert: sent once, and the server's own figure is shown
    expect(outcome).toEqual({ sent: false });
    expect([drawn, still]).toEqual(["-10.00", "-10.00"]);
    expect(first(later).remaining).toBe("from the server");
    expect(server.asked.filter((a) => a === "PUT /pots")).toHaveLength(1);
    expect([later.status.waiting, shelf.waiting()]).toEqual([0, []]);
  });

  it("sends changes in the order they were made", async () => {
    // Arrange
    const server = madeUpServer();
    const store = open(server);
    await store.sync();
    server.down = true;
    await store.change(budget("30.00"));
    await store.change({ kind: "order", pot_ids: [2, 1] });
    await store.change(budget("50.00"));

    // Act
    server.down = false;
    server.asked = [];
    await store.tryAgain();

    // Assert
    expect(server.asked.filter((a) => a.startsWith("PUT"))).toEqual(["PUT /pots", "PUT /pot-order", "PUT /pots"]);
    expect(server.pots.pots[0]!.budget).toBe("50.00");
  });

  it("says so, and puts the figure right, if the server won't take a change that waited", async () => {
    // Arrange
    const server = madeUpServer();
    const refused: string[] = [];
    const store = open(server, memoryShelf(), refused);
    await store.sync();
    server.down = true;
    await store.change(budget("30.00"));

    // Act
    server.down = false;
    server.refuse = new Refused(404, "Pot not found");
    await store.tryAgain();

    // Assert
    expect(refused).toEqual(["The new budget couldn't be saved. Pot not found"]);
    expect([first(store).budget, store.status.waiting]).toEqual(["100.00", 0]);
  });
});

describe("when the server answers", () => {
  it("gives the server's words to whoever made a change it refuses", async () => {
    // Arrange
    const server = madeUpServer();
    const refused: string[] = [];
    const store = open(server, memoryShelf(), refused);
    await store.sync();
    server.refuse = new Refused(422, "Parts must add up");

    // Act and assert
    await expect(store.change(budget("1.00"))).rejects.toThrow("Parts must add up");
    expect([first(store).budget, refused.length]).toEqual(["100.00", 0]);
  });

  it("notices when this phone has been removed, and keeps what was waiting", async () => {
    const server = madeUpServer();
    const store = open(server);
    await store.sync();
    server.refuse = new Refused(401, "Invalid device token");

    const outcome = await store.change(budget("1.00"));

    expect(outcome).toEqual({ sent: false });
    expect(store.status).toMatchObject({ signedOut: true, waiting: 1 });
  });

  it("doesn't redraw for the same answer twice", async () => {
    const server = madeUpServer();
    const store = open(server);
    await store.load("/pots");
    const one = store.read("/pots");
    server.pots = potsAnswer();

    await store.load("/pots");

    expect(store.read("/pots")).toBe(one);
  });

  it("forgets the payments of months gone by and of pots that were removed", async () => {
    const server = madeUpServer();
    const shelf = memoryShelf();
    const store = open(server, shelf);
    await store.sync();
    server.pots = potsAnswer([pot(1)], { month: "2027-01" });

    await store.sync();

    const kept = shelf.answers().map((a) => a.path);
    expect(kept.filter((p) => p.startsWith("/pots/"))).toEqual(["/pots/1/items?month=2027-01"]);
  });

  it("leaves nothing behind after signing out", async () => {
    const shelf = memoryShelf();
    const store = open(madeUpServer(), shelf);
    await store.sync();

    store.close(true);

    expect([shelf.answers(), shelf.waiting()]).toEqual([[], []]);
  });
});

it("takes an address however it's typed", () => {
  expect(serverAddress(" Pots.Example/ ")).toBe("https://pots.example");
  expect(serverAddress("http://10.0.2.2:5180")).toBe("http://10.0.2.2:5180");
  expect([serverAddress(""), serverAddress("two words"), serverAddress("ftp://x")]).toEqual([null, null, null]);
});

describe("one change straight after another", () => {
  it("sends the second as soon as the first has gone", async () => {
    // Arrange
    const server = madeUpServer();
    const store = open(server);
    await store.sync();

    // Act: the second is made in the moment between the queue emptying and the sending ending
    let second: Promise<unknown> | null = null;
    store.subscribe(() => {
      if (!second && store.status.waiting === 0) second = Promise.resolve().then(() => store.change(budget("175.00")));
    });
    await store.change(budget("150.00"));
    const outcome = await Promise.race([second, new Promise((r) => setTimeout(r, 300, "never sent"))]);

    // Assert
    expect(outcome).toMatchObject({ sent: true });
    expect(store.status.waiting).toBe(0);
    expect(server.pots.pots[0]!.budget).toBe("175.00");
  });
});
