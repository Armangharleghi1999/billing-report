// Getting started: what's done, worked out from the account itself rather than from ticks.

export interface Progress {
  installed: boolean;
  budgets: boolean;
  names: boolean;
  payments: boolean;
}

export function progressOf(account: { installed: boolean; budgets: (string | number)[]; names: string[]; payments: number }): Progress {
  return {
    installed: account.installed,
    budgets: account.budgets.some((b) => Number(b) > 0),
    names: account.names.length > 0,
    payments: account.payments > 0,
  };
}

/** "2 of 4 done", and "All done" at the end. */
export function progressWords(progress: Progress): string {
  const steps = Object.values(progress);
  const done = steps.filter(Boolean).length;
  return done === steps.length ? "All done" : `${done} of ${steps.length} done`;
}
