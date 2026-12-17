/* Shared pack viewer: renders each screen into a 1440-wide frame, scaled to fit,
   in light, night, or both side by side. Each pack defines window.PACK. */
(() => {
  const P = (d) => `<path d="${d}"/>`;
  const svg = (inner, extra = "") =>
    `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${inner}</svg>`;
  window.ICON = {
    pots: svg(P("M5 9h14l-1.2 10.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z") + P("M4 9h16") + P("M9 5.5c0-1 1.3-2 3-2s3 1 3 2V9")),
    review: svg(P("M4 13l2.5-7.5A2 2 0 0 1 8.4 4h7.2a2 2 0 0 1 1.9 1.5L20 13") + P("M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5h-4.5l-1.5 2.5h-4L8.5 13z")),
    setup: svg(P("M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1") + P("M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1")),
    dashboard: svg(P("M4 20V10") + P("M10 20V4") + P("M16 20v-7") + P("M21 20H3")),
    upload: svg(P("M12 15V4") + P("M7.5 8.5 12 4l4.5 4.5") + P("M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3")),
    transactions: svg(P("M8 6h12") + P("M8 12h12") + P("M8 18h12") + P("M4 6h.01") + P("M4 12h.01") + P("M4 18h.01")),
    budgeting: svg(P("M4 6h10") + P("M18 6h2") + P("M4 12h4") + P("M12 12h8") + P("M4 18h12") + P("M20 18h0") + '<circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
    labelling: svg(P("M3.5 12.5 11 5h8v8l-7.5 7.5a1.5 1.5 0 0 1-2.1 0l-5.9-5.9a1.5 1.5 0 0 1 0-2.1z") + '<circle cx="15" cy="9" r="1.3"/>'),
    settings: svg('<circle cx="12" cy="12" r="3"/>' + P("M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z")),
    refresh: svg(P("M20 11a8 8 0 0 0-14.6-4.5L4 8") + P("M4 4v4h4") + P("M4 13a8 8 0 0 0 14.6 4.5L20 16") + P("M20 20v-4h-4")),
    search: svg('<circle cx="11" cy="11" r="6.5"/>' + P("m20 20-4.2-4.2")),
    chevronL: svg(P("m15 18-6-6 6-6")),
    chevronR: svg(P("m9 18 6-6-6-6")),
    chevronD: svg(P("m6 9 6 6 6-6")),
    check: svg(P("m5 12.5 4.5 4.5L19 7.5")),
    x: svg(P("M6 6l12 12") + P("M18 6 6 18")),
    plus: svg(P("M12 5v14") + P("M5 12h14")),
    split: svg(P("M12 21v-6") + P("M12 15 6 9V4") + P("M12 15l6-6V4") + P("M4 6l2-2 2 2") + P("M16 6l2-2 2 2")),
    move: svg(P("M5 12h14") + P("m13 6 6 6-6 6")),
    tap: svg('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/>' + P("M11 18.5h2")),
    edit: svg(P("M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z") + P("m13.5 6.5 4 4")),
    filter: svg(P("M4 5h16l-6 7.5V19l-4 1.5v-8z")),
    calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/>' + P("M3.5 10h17") + P("M8 3v4") + P("M16 3v4")),
    file: svg(P("M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z") + P("M14 3v5h5")),
    alert: svg(P("M12 4 2.8 19.5h18.4z") + P("M12 10v4.5") + P("M12 17.2h.01")),
    up: svg(P("m6 15 6-6 6 6")),
    down: svg(P("m6 9 6 6 6-6")),
    trash: svg(P("M4 7h16") + P("M10 11v6") + P("M14 11v6") + P("M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12") + P("M9 7V4.5h6V7")),
    lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2"/>' + P("M8 10.5V7.5a4 4 0 0 1 8 0v3")),
    arrowIn: svg(P("M12 4v13") + P("m6.5 11.5 5.5 5.5 5.5-5.5") + P("M5 20h14")),
    more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
    sun: svg('<circle cx="12" cy="12" r="4"/>' + P("M12 2.5v2") + P("M12 19.5v2") + P("M2.5 12h2") + P("M19.5 12h2") + P("m5.3 5.3 1.4 1.4") + P("m17.3 17.3 1.4 1.4") + P("m5.3 18.7 1.4-1.4") + P("m17.3 6.7 1.4-1.4")),
    moon: svg(P("M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z")),
    menu: svg(P("M4 7h16M4 12h16M4 17h16")),
    share: svg(P("M12 3.5v11") + P("M8.5 7 12 3.5 15.5 7") + P("M7 10.5H6a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 6 20.5h12a1.5 1.5 0 0 0 1.5-1.5v-7a1.5 1.5 0 0 0-1.5-1.5h-1")),
    tabs: svg(P("M8 8V5.5A1.5 1.5 0 0 1 9.5 4h9A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H16") + '<rect x="4" y="8" width="12" height="12" rx="1.5"/>'),
    book: svg(P("M4.5 5.5A1.5 1.5 0 0 1 6 4h5v15.5H6a1.5 1.5 0 0 0-1.5 1.5z") + P("M19.5 5.5A1.5 1.5 0 0 0 18 4h-5v15.5h5a1.5 1.5 0 0 1 1.5 1.5z")),
  };

  const NAV = [
    { group: "Live pots", items: [["pots", "Pots", "pots"], ["review", "To review", "review"], ["setup", "Setup & accounts", "setup"]] },
    { group: "History", items: [["dashboard", "Dashboard", "dashboard"], ["upload", "Upload", "upload"], ["transactions", "Transactions", "transactions"], ["budgeting", "Budgeting", "budgeting"], ["labelling", "Labelling", "labelling"], ["settings", "Settings", "settings"]] },
  ];
  window.NAV = NAV;

  /* Narrow (phone) packs: a frame whose content is marked data-grow lengthens to show the whole page. */
  const grow = (root) => root.querySelectorAll(".frame").forEach((f) => {
    const g = f.querySelector("[data-grow]"); if (!g) return;
    const extra = g.scrollHeight - g.clientHeight;
    if (extra > 0) f.style.height = parseFloat(f.style.height) + extra + "px";
  });
  const uniq = (html, k) => html.replace(/id="([^"]+)"/g, `id="$1-${k}"`).replace(/url\(#([^)]+)\)/g, `url(#$1-${k})`);
  function mount() {
    const pack = window.PACK;
    const root = document.getElementById("viewer");
    const q = new URLSearchParams(location.search), solo = q.get("solo");
    if (solo) {
      const sc = pack.screens.find((x) => x.id === solo), m = q.get("mode") || "light";
      document.body.style.background = "transparent";
      root.innerHTML = `<div class="frame" data-theme="${m}" style="position:relative;height:${sc.h || 900}px${pack.width ? `;width:${pack.width}px` : ""}">${uniq(sc.render(m), m[0])}</div>`;
      grow(root); document.fonts.ready.then(() => grow(root));
      return;
    }
    const saved = localStorage.getItem("pack-mode") || "both";
    root.innerHTML = `
      <div class="vbar" role="toolbar" aria-label="Viewer">
        <a class="vbar-home" href="banknote.html">${window.ICON.chevronL}<span>Banknote</span></a>
        <span class="vbar-title">${pack.name}</span>
        <div class="vbar-modes" role="radiogroup" aria-label="Mode">
          ${["light", "night", "both"].map((m) => `<button role="radio" data-mode="${m}" aria-checked="${m === saved}">${m === "light" ? window.ICON.sun : m === "night" ? window.ICON.moon : ""}${m[0].toUpperCase() + m.slice(1)}</button>`).join("")}
        </div>
        <label class="vbar-jump"><span class="sr">Jump to screen</span>
          <select>${pack.screens.map((s, i) => `<option value="s-${s.id}">${s.n || String(i + 1).padStart(2, "0")} · ${s.title}</option>`).join("")}</select>
        </label>
      </div>
      <header class="pack-intro">${pack.intro()}</header>
      <div class="shots ${pack.width ? "narrow" : ""}">${pack.screens
        .map(
          (s, i) => `<section class="shot" id="s-${s.id}">
            <div class="shot-cap"><span class="shot-n">${s.n || String(i + 1).padStart(2, "0")}</span><h2>${s.title}</h2><p>${s.note}</p></div>
            <div class="shot-row">
              <div class="frame-wrap" data-for="light"><div class="frame" data-theme="light" style="height:${s.h || 900}px${pack.width ? `;width:${pack.width}px` : ""}">${uniq(s.render("light"), "l")}</div></div>
              <div class="frame-wrap" data-for="night"><div class="frame" data-theme="night" style="height:${s.h || 900}px${pack.width ? `;width:${pack.width}px` : ""}">${uniq(s.render("night"), "n")}</div></div>
            </div>
          </section>`
        )
        .join("")}</div>
      <footer class="vfoot">Sample data only. Every name, merchant and amount is invented for these mocks.</footer>`;

    const setMode = (m) => {
      document.body.dataset.mode = m;
      localStorage.setItem("pack-mode", m);
      root.querySelectorAll(".vbar-modes button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === m)));
      fit();
    };
    root.querySelectorAll(".vbar-modes button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    root.querySelector(".vbar-jump select").addEventListener("change", (e) => document.getElementById(e.target.value).scrollIntoView({ behavior: "smooth" }));
    function fit() {
      const both = document.body.dataset.mode === "both";
      const avail = Math.min(document.documentElement.clientWidth - 64, both ? 3000 : 1600);
      const w = both ? (avail - 24) / 2 : avail;
      const fw0 = pack.width || 1440, z = pack.width ? 1 : Math.min(1, w / 1440);
      root.querySelectorAll(".frame-wrap").forEach((fw) => {
        const f = fw.firstElementChild;
        fw.style.width = fw0 * z + "px";
        fw.style.height = parseFloat(f.style.height) * z + "px";
        f.style.transform = `scale(${z})`;
      });
    }
    grow(root); document.fonts.ready.then(() => { grow(root); fit(); });
    window.addEventListener("resize", fit);
    window.addEventListener("keydown", (e) => {
      if (e.target.closest("input,select,textarea")) return;
      if (e.key === "1") setMode("light");
      if (e.key === "2") setMode("night");
      if (e.key === "3") setMode("both");
    });
    setMode(new URLSearchParams(location.search).get("mode") || saved);
  }
  document.addEventListener("DOMContentLoaded", mount);
})();
