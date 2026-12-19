import { useEffect } from "react";
import { Band, Mark } from "../ui/marks";

/** A page in front of the app: one note on the paper, with the mark above it. */
export function Door({ title, children, foot, wide }: { title: string; children: React.ReactNode; foot?: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    document.title = title.includes("Pots") ? title : `${title} · Pots`;
  }, [title]);
  return (
    <main className="door">
      <div className={`door-in ${wide ? "wide" : ""}`}>
        <div className="door-mark">
          <Mark size={40} />
          <span>Pots</span>
        </div>
        <section className="pod">
          <div className="pod-in">
            <div className="pod-band">
              <Band h={60} n={7} />
            </div>
            <div className="door-b">
              <h1>{title}</h1>
              {children}
            </div>
          </div>
        </section>
        {foot && <div className="door-foot">{foot}</div>}
      </div>
    </main>
  );
}
