// Talking to the server. Every answer is one of three things: what was asked for, a
// refusal in the server's own words, or no answer at all (NoConnection).

/** The server can't be reached: no signal, it's switched off, or it's starting up. */
export class NoConnection extends Error {
  constructor() {
    super("The server isn't answering");
    this.name = "NoConnection";
  }
}

/** The server answered, and said no. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "Refused";
  }
}

const PATIENCE = 12_000;
/** Asking the bank for new payments takes the server a while. */
export const BANK_PATIENCE = 60_000;

/** FastAPI sends { detail: "…" }, or a list of what was wrong with the request. */
function reason(status: number, text: string): string {
  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
    if (Array.isArray(detail) && typeof detail[0]?.msg === "string") return detail[0].msg;
  } catch {
    // not JSON: say something of our own
  }
  return status === 404 ? "That's no longer there." : "The server couldn't do that.";
}

/** Gateways say these when the server behind them is down. */
const DOWN = new Set([502, 503, 504]);

export async function call<T>(
  url: string,
  opts: { method?: string; body?: unknown; token?: string; patience?: number } = {}
): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.patience ?? PATIENCE);
  let status: number;
  let text: string;
  try {
    const answer = await fetch(url, {
      method: opts.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: stop.signal,
      // The app keeps its own copy, locked; the phone's shared cache mustn't.
      cache: "no-store",
      credentials: "omit",
    });
    status = answer.status;
    text = await answer.text();
  } catch {
    throw new NoConnection();
  } finally {
    clearTimeout(timer);
  }
  if (DOWN.has(status)) throw new NoConnection();
  if (status < 200 || status > 299) throw new Refused(status, reason(status, text));
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    // A sign-in page from a café's wi-fi, or the wrong address
    throw new NoConnection();
  }
}

/** A typed address as the app uses it: "pots.example" → "https://pots.example". Null if it isn't one. */
export function serverAddress(text: string): string | null {
  let t = text.trim().replace(/\/+$/, "");
  if (!t) return null;
  if (!/^[a-z]+:\/\//i.test(t)) t = `https://${t}`;
  const m = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:]+\])(:\d{1,5})?$/i.exec(t);
  return m ? `${m[1]!.toLowerCase()}://${m[2]!.toLowerCase()}${m[3] ?? ""}` : null;
}
