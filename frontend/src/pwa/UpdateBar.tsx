import { useEffect, useState } from "react";
import { watchForUpdates } from "./updates";

/** "A new version of Pots is ready": shown until it's used. */
export function UpdateBar() {
  const [use, setUse] = useState<(() => void) | null>(null);
  useEffect(() => watchForUpdates((ready) => setUse(() => ready)), []);
  if (!use) return null;
  return (
    <div className="toast" role="status">
      A new version of Pots is ready.
      <button className="btn pri sm" onClick={use}>
        Reload
      </button>
    </div>
  );
}
