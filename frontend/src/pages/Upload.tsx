import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import { type DuplicateItem, type IngestResult, resolveDuplicates, uploadStatement } from "../api/client";
import { shortDate } from "../api/pots";
import { Icon } from "../ui/Icon";
import { Mark } from "../ui/marks";
import { Fig } from "../ui/money";
import { Page, Panel } from "../ui/Page";

interface FileResult {
  filename: string;
  result?: IngestResult;
  error?: string;
}

type Group = { statementId: number; filename: string; duplicates: DuplicateItem[] };

const SOURCE: Record<string, string> = { amex: "Amex", chase: "Chase", barclaycard: "Barclaycard" };

export default function Upload() {
  const [fileResults, setFileResults] = useState<FileResult[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  const onDrop = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setFileResults([]);
    setGroups([]);
    const results: FileResult[] = [];
    const found: Group[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setProgress(files.length > 1 ? `Reading ${i + 1} of ${files.length}…` : "Reading…");
      try {
        const res = await uploadStatement(file);
        results.push({ filename: file.name, result: res });
        if (res.duplicates.length > 0 && res.statement_id != null) {
          found.push({ statementId: res.statement_id, filename: file.name, duplicates: res.duplicates });
        }
      } catch (e) {
        results.push({ filename: file.name, error: (e as Error).message });
      }
      setFileResults([...results]);
    }
    setProgress(null);
    setGroups(found);
  }, []);

  const { getRootProps, getInputProps, isDragActive, open: choose } = useDropzone({
    onDrop,
    accept: { "application/pdf": [".pdf"] },
    multiple: true,
    noClick: true,
  });

  const totalNew = fileResults.reduce((s, r) => s + (r.result?.new_count ?? 0), 0);
  const totalDups = fileResults.reduce((s, r) => s + (r.result?.duplicate_count ?? 0), 0);

  return (
    <Page title="Upload" sub="Statements from Amex, Chase or Barclaycard">
      <div className={`upload-grid ${groups.length ? "" : "solo"}`}>
        <div>
          <div {...getRootProps({ className: `drop ${isDragActive ? "over" : ""}` })}>
            <input {...getInputProps()} aria-label="Statement PDFs" />
            <div>
              <div className="drop-mark">
                <Mark size={54} />
              </div>
              <div className="bod drop-title">{progress ?? (isDragActive ? "Drop them here" : "Drop statements here")}</div>
              <p className="faint">PDFs from Amex, Chase or Barclaycard. The source is detected automatically.</p>
              <button className="btn pri" onClick={choose} disabled={progress !== null}>
                Choose files
              </button>
            </div>
          </div>

          {fileResults.length > 0 && (
            <Panel
              title="This upload"
              extra={
                fileResults.length > 1 && (
                  <span className="faint small">
                    {totalNew} new · {totalDups} duplicate{totalDups === 1 ? "" : "s"}
                  </span>
                )
              }
              bodyClass={null}
              style={{ marginTop: 22 }}
            >
              <table className="t">
                <thead>
                  <tr>
                    <th>File</th>
                    <th className="r">New</th>
                    <th className="r">Duplicates</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {fileResults.map((fr) => (
                    <FileRow key={fr.filename} fr={fr} open={open === fr.filename} onToggle={() => setOpen((o) => (o === fr.filename ? null : fr.filename))} />
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
        </div>

        {groups.map((g) => (
          <Duplicates key={g.statementId} group={g} onDone={() => setGroups((gs) => gs.filter((x) => x !== g))} />
        ))}
      </div>
    </Page>
  );
}

function FileRow({ fr, open, onToggle }: { fr: FileResult; open: boolean; onToggle: () => void }) {
  const r = fr.result;
  const rows = r?.new ?? [];
  return (
    <>
      <tr>
        <td>
          <b className="file-name">{fr.filename}</b>
          <span className="micro">
            {r?.detected_source ? SOURCE[r.detected_source] ?? r.detected_source : ""}
            {r?.skipped_live_sync ? ` · ${r.skipped_live_sync} already from bank sync` : ""}
          </span>
          {fr.error && <div className="neg small">{fr.error}</div>}
          {rows.length > 0 && (
            <button className="linkish small" style={{ display: "block", marginTop: 2 }} aria-expanded={open} onClick={onToggle}>
              {open ? "Hide the payments" : `See the ${rows.length} new payment${rows.length === 1 ? "" : "s"}`}
            </button>
          )}
        </td>
        <td className="r">
          <span className="fig" style={{ fontSize: 20 }}>
            {r?.new_count ?? 0}
          </span>
        </td>
        <td className="r">
          <span className="fig" style={{ fontSize: 20 }}>
            {r?.duplicate_count ?? 0}
          </span>
        </td>
        <td>
          {fr.error ? (
            <span className="st over">Error</span>
          ) : (
            <span className="stamp">
              <Icon name="check" />
              Imported
            </span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="sub-items">
          <td colSpan={4}>
            <table className="t compact">
              <tbody>
                {rows.slice(0, 50).map((t, j) => (
                  <tr key={j}>
                    <td className="faint nowrap">{shortDate(t.date)}</td>
                    <td className="micro">{t.description}</td>
                    <td className="faint small">{t.category ?? "To review"}</td>
                    <td className="r">
                      <Fig value={Number(t.amount)} plus={t.is_credit} className={t.is_credit ? "in" : ""} />
                    </td>
                  </tr>
                ))}
                {rows.length > 50 && (
                  <tr>
                    <td colSpan={4} className="faint small">
                      and {rows.length - 50} more, in Transactions
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * Payments this statement shares with ones already here. Skip keeps what's here; Replace
 * (as the server does it today) deletes what's here without adding the statement's line.
 */
function Duplicates({ group, onDone }: { group: Group; onDone: () => void }) {
  const hashes = group.duplicates.map((d, i) => d.incoming.dedup_hash ?? `idx-${i}`);
  const [choice, setChoice] = useState<Record<string, "skip" | "replace">>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const replacing = hashes.filter((h) => choice[h] === "replace").length;

  const save = async (all?: "skip") => {
    setSaving(true);
    setError(null);
    try {
      const resolutions = group.duplicates
        .filter((d) => d.incoming.dedup_hash)
        .map((d) => ({ dedup_hash: d.incoming.dedup_hash!, action: all ?? choice[d.incoming.dedup_hash!] ?? "skip" }));
      await resolveDuplicates(group.statementId, resolutions);
      setDone(all || replacing === 0 ? "Skipped them all." : `Replaced ${replacing}, skipped ${resolutions.length - replacing}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel
      title={`${group.duplicates.length} possible duplicate${group.duplicates.length === 1 ? "" : "s"}`}
      extra={<span className="faint small file-name">{group.filename}</span>}
      style={{ borderColor: "var(--ink-3)" }}
      bodyClass={null}
    >
      {done ? (
        <div className="pb row-flex">
          <span className="stamp">
            <Icon name="check" />
            Sorted
          </span>
          <span className="muted">{done}</span>
          <span className="grow" />
          <button className="btn sm ghost" onClick={onDone}>
            Close
          </button>
        </div>
      ) : (
        <>
          <p className="muted pb small" style={{ paddingBottom: 4, margin: 0 }}>
            These are already here. Skip keeps what you have. Replace deletes the one you have, and the statement's
            line isn't added in its place, so choose it only to remove a payment.
          </p>
          <div style={{ overflowX: "auto" }}>
          <table className="t">
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th className="r">Amount</th>
                <th>Here since</th>
                <th className="r">Choice</th>
              </tr>
            </thead>
            <tbody>
              {group.duplicates.map((d, i) => {
                const h = hashes[i];
                const c = choice[h] ?? "skip";
                return (
                  <tr key={h}>
                    <td className="faint nowrap">{shortDate(d.incoming.date)}</td>
                    <td className="micro" style={{ color: "var(--ink)" }}>
                      {d.incoming.description}
                    </td>
                    <td className="r">
                      <Fig value={Number(d.incoming.amount)} style={{ fontWeight: 600 }} />
                    </td>
                    <td className="faint small nowrap" title={d.existing.description}>
                      {shortDate(d.existing.date)}
                      {d.existing.account ? ` · ${d.existing.account}` : ""}
                    </td>
                    <td className="r">
                      <div className="seg sm" role="radiogroup" aria-label={`${d.incoming.description} on ${shortDate(d.incoming.date)}`}>
                        {(["skip", "replace"] as const).map((a) => (
                          <button key={a} role="radio" aria-checked={c === a} onClick={() => setChoice((x) => ({ ...x, [h]: a }))} disabled={!d.incoming.dedup_hash}>
                            {a === "skip" ? "Skip" : "Replace"}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {error && <p className="err pb">{error}</p>}
          <div className="pb row-flex" style={{ justifyContent: "flex-end" }}>
            <button className="btn" onClick={() => save("skip")} disabled={saving}>
              Skip all
            </button>
            <button className="btn pri" onClick={() => save()} disabled={saving}>
              {saving ? "Saving…" : replacing ? `Save, replacing ${replacing}` : "Save, skipping all"}
            </button>
          </div>
        </>
      )}
    </Panel>
  );
}
