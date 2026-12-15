import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icon";
import { Band } from "./marks";

/** A page: its title on the engraved band, optional actions, then the content. */
export function Page({
  title,
  sub,
  actions,
  back,
  children,
  wide,
}: {
  title: React.ReactNode;
  sub?: React.ReactNode;
  actions?: React.ReactNode;
  back?: { to: string; label: string };
  children: React.ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (typeof title === "string") document.title = `${title} · Pots`;
  }, [title]);
  return (
    <>
      <header className="top">
        <Band />
        <div>
          {back && (
            <Link className="backl" to={back.to}>
              <Icon name="chevronL" />
              {back.label}
            </Link>
          )}
          <h1>{title}</h1>
          {sub && <div className="sub">{sub}</div>}
        </div>
        <span className="grow desk" />
        {actions && <div className="acts">{actions}</div>}
      </header>
      <div className="content" style={wide ? undefined : undefined}>
        {children}
      </div>
    </>
  );
}

/** A titled panel: the serif heading on a ruled bar, then its body. */
export function Panel({
  title,
  extra,
  children,
  strong,
  className = "",
  style,
  bodyClass = "pb",
}: {
  title?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  strong?: boolean;
  className?: string;
  style?: React.CSSProperties;
  bodyClass?: string | null;
}) {
  return (
    <section className={`panel ${strong ? "strong" : ""} ${className}`} style={style}>
      {title != null && (
        <div className="ph">
          {typeof title === "string" ? <h2>{title}</h2> : title}
          {extra && (
            <>
              <span className="grow" />
              {extra}
            </>
          )}
        </div>
      )}
      {bodyClass === null ? children : <div className={bodyClass}>{children}</div>}
    </section>
  );
}

/** Status words, fixed across the app. */
export const STATUS = { ok: "On pace", ahead: "Ahead of the month", over: "Over budget" } as const;
export type Status = keyof typeof STATUS;

export function StatusPill({ status }: { status: Status }) {
  return <span className={`st ${status}`}>{STATUS[status]}</span>;
}
