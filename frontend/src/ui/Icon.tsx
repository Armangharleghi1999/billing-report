// The web icon set from the design pack (design-packs/viewer.js). Each maps to an SF Symbol on iPhone.

const P = (d: string) => `<path d="${d}"/>`;

const PATHS = {
  pots: P("M5 9h14l-1.2 10.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z") + P("M4 9h16") + P("M9 5.5c0-1 1.3-2 3-2s3 1 3 2V9"),
  review: P("M4 13l2.5-7.5A2 2 0 0 1 8.4 4h7.2a2 2 0 0 1 1.9 1.5L20 13") + P("M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5h-4.5l-1.5 2.5h-4L8.5 13z"),
  setup: P("M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1") + P("M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"),
  dashboard: P("M4 20V10") + P("M10 20V4") + P("M16 20v-7") + P("M21 20H3"),
  upload: P("M12 15V4") + P("M7.5 8.5 12 4l4.5 4.5") + P("M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"),
  transactions: P("M8 6h12") + P("M8 12h12") + P("M8 18h12") + P("M4 6h.01") + P("M4 12h.01") + P("M4 18h.01"),
  budgeting: P("M4 6h10") + P("M18 6h2") + P("M4 12h4") + P("M12 12h8") + P("M4 18h12") + P("M20 18h0") + '<circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  labelling: P("M3.5 12.5 11 5h8v8l-7.5 7.5a1.5 1.5 0 0 1-2.1 0l-5.9-5.9a1.5 1.5 0 0 1 0-2.1z") + '<circle cx="15" cy="9" r="1.3"/>',
  settings: '<circle cx="12" cy="12" r="3"/>' + P("M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"),
  refresh: P("M20 11a8 8 0 0 0-14.6-4.5L4 8") + P("M4 4v4h4") + P("M4 13a8 8 0 0 0 14.6 4.5L20 16") + P("M20 20v-4h-4"),
  search: '<circle cx="11" cy="11" r="6.5"/>' + P("m20 20-4.2-4.2"),
  chevronL: P("m15 18-6-6 6-6"),
  chevronR: P("m9 18 6-6-6-6"),
  chevronD: P("m6 9 6 6 6-6"),
  check: P("m5 12.5 4.5 4.5L19 7.5"),
  x: P("M6 6l12 12") + P("M18 6 6 18"),
  plus: P("M12 5v14") + P("M5 12h14"),
  split: P("M12 21v-6") + P("M12 15 6 9V4") + P("M12 15l6-6V4") + P("M4 6l2-2 2 2") + P("M16 6l2-2 2 2"),
  move: P("M5 12h14") + P("m13 6 6 6-6 6"),
  tap: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/>' + P("M11 18.5h2"),
  edit: P("M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z") + P("m13.5 6.5 4 4"),
  filter: P("M4 5h16l-6 7.5V19l-4 1.5v-8z"),
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/>' + P("M3.5 10h17") + P("M8 3v4") + P("M16 3v4"),
  file: P("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z") + P("M14 3v5h5"),
  alert: P("M12 4 2.8 19.5h18.4z") + P("M12 10v4.5") + P("M12 17.2h.01"),
  up: P("m6 15 6-6 6 6"),
  down: P("m6 9 6 6 6-6"),
  trash: P("M4 7h16") + P("M10 11v6") + P("M14 11v6") + P("M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12") + P("M9 7V4.5h6V7"),
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/>' + P("M8 10.5V7.5a4 4 0 0 1 8 0v3"),
  key: '<circle cx="8" cy="15" r="4.5"/>' + P("m11.5 11.5 8-8") + P("m16 7 3 3"),
  person: '<circle cx="12" cy="8" r="4"/>' + P("M4.5 20.5a7.5 7.5 0 0 1 15 0"),
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2"/>' + P("M11 18.5h2"),
  bank: P("M3.5 9.5 12 4l8.5 5.5z") + P("M6 12.5V17") + P("M10 12.5V17") + P("M14 12.5V17") + P("M18 12.5V17") + P("M3.5 20h17"),
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="1.5"/>' + P("M15.5 8.5v-3A1.5 1.5 0 0 0 14 4H5a1.5 1.5 0 0 0-1.5 1.5V14A1.5 1.5 0 0 0 5 15.5h3.5"),
  arrowIn: P("M12 4v13") + P("m6.5 11.5 5.5 5.5 5.5-5.5") + P("M5 20h14"),
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/>' + P("M12 2.5v2") + P("M12 19.5v2") + P("M2.5 12h2") + P("M19.5 12h2") + P("m5.3 5.3 1.4 1.4") + P("m17.3 17.3 1.4 1.4") + P("m5.3 18.7 1.4-1.4") + P("m17.3 6.7 1.4-1.4"),
  moon: P("M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"),
  menu: P("M4 7h16M4 12h16M4 17h16"),
  // the drag handle for reordering pots
  grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>',
  undo: P("M9 14 4 9l5-5") + P("M4 9h10.5a5.5 5.5 0 0 1 0 11H11"),
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "ic", label }: { name: IconName; className?: string; label?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
