import { useState } from "react";
import { Icon } from "./Icon";

/** A link or token that's shown once, with a button to copy it. */
export function Secret({ value, label, note }: { value: string; label: string; note?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="secret">
      <label className="field">
        <span className="lbl">{label}</span>
        <span className="row-flex">
          <input className="input grow" readOnly value={value} onFocus={(e) => e.target.select()} />
          <button
            className="btn"
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(value);
                setCopied(true);
              } catch {
                setCopied(false); // the field can still be copied by hand
              }
            }}
          >
            <Icon name={copied ? "check" : "copy"} />
            <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
          </button>
        </span>
      </label>
      {note && <p className="note">{note}</p>}
    </div>
  );
}
