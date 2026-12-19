import { useCallback, useEffect, useState } from "react";

/** Something fetched when a panel opens: null while loading, with `reload` after a change. */
export function useLoaded<T>(fetcher: () => Promise<T>): { data: T | null; error: string | null; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await fetcher());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    // The fetchers are module functions: they never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload };
}
