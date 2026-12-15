/* Banknote kit: drawing helpers shared by every Banknote page. Needs sample-data.js and viewer.js (for ICON) first.
   Everything here draws from CSS variables, so one helper serves light, night, web and iPhone. Sample data only. */
window.BK = (() => {
  const S = window.SAMPLE, gbp = S.gbp, M = S.month, H = S.history;
  const pc = (id) => `var(--p${id})`;
  const pk = (id) => `<i class="pk" style="color:${pc(id)}"></i>`;
  const potOfCat = (c) => S.pots.find((p) => p.cats.includes(c)) || S.pots[4];
  const potByName = (n) => S.pots.find((p) => p.name === n);
  const ST = { ok: "On pace", ahead: "Ahead of the month", over: "Over budget" };
  const status = (s) => `<span class="st ${s}">${ST[s]}</span>`;
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  /* sign set in the sans: Bodoni's and New York's minus and plus are hairlines */
  const signs = (html) => html.replace(/>([−+])£/g, '><span class="mn">$1</span>£');

  /* Engraved bar. Three marks: engraved lines = spent, hatching = pending, blank paper = left.
     Spending past the budget runs on beyond the budget mark in crimson. The notch above is today,
     placed on the part of the budget left after upfront payments (they don't count towards pace). */
  let EB = 0;
  function ebar(o) {
    const { w = 200, h = 12, budget, net, pending = 0, ink, upfront = 0, today = false } = o;
    const id = "eb" + (EB++), sp = Math.max(0, net) / budget, pe = (Math.max(0, net) + pending) / budget;
    const scale = Math.max(1, sp), X = (f) => (f / scale) * w, top = today ? 8 : 1;
    const per = Math.max(7, h * .75), amp = h / 2 - 1.2;
    const waves = (x0, x1, col) => { let g = ""; for (let k = 0; k < 4; k++) { let d = ""; for (let x = x0; x <= x1 + .5; x += 1.5) { const y = top + h / 2 + amp * Math.sin((x / per) * 2 * Math.PI + k * Math.PI / 2); d += (d ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(2); } g += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${h > 16 ? 1.1 : .9}"/>`; } return g; };
    let g = `<rect x=".5" y="${top + .5}" width="${X(1) - 1}" height="${h - 1}" fill="none" stroke="var(--track)" stroke-width="1" rx="1.5"/>`;
    const s1 = X(Math.min(sp, 1));
    if (s1 > 0) g += `<clipPath id="${id}a"><rect x="0" y="${top}" width="${s1}" height="${h}" rx="1.5"/></clipPath><g clip-path="url(#${id}a)"><rect x="0" y="${top}" width="${s1}" height="${h}" fill="${ink}" opacity=".16"/>${waves(0, s1, ink)}</g>`;
    if (pe > sp && sp < 1) { const p1 = X(Math.min(pe, 1)); let hd = ""; for (let x = s1 - h; x < p1 + h; x += 3.2) hd += `M${x.toFixed(1)} ${top + h}L${(x + h).toFixed(1)} ${top}`; g += `<clipPath id="${id}b"><rect x="${s1}" y="${top}" width="${p1 - s1}" height="${h}"/></clipPath><g clip-path="url(#${id}b)"><path d="${hd}" stroke="${ink}" stroke-width=".9" opacity=".75"/></g><rect x="${s1}" y="${top + .5}" width="${p1 - s1 - .5}" height="${h - 1}" fill="none" stroke="${ink}" stroke-width="1" stroke-dasharray="2.5 2"/>`; }
    if (sp > 1) { const o0 = X(1), o1 = Math.max(X(sp), o0 + 5); g += `<clipPath id="${id}c"><rect x="${o0}" y="${top}" width="${o1 - o0}" height="${h}"/></clipPath><g clip-path="url(#${id}c)"><rect x="${o0}" y="${top}" width="${o1 - o0}" height="${h}" fill="var(--over)" opacity=".2"/>${waves(o0, o1, "var(--over)")}</g><line x1="${o0}" x2="${o0}" y1="${top - 3}" y2="${top + h + 3}" stroke="var(--ink)" stroke-width="1.5"/>`; }
    if (today) { const up = Math.min(upfront / budget, 1), tf = up + M.fraction * (1 - up), tx = X(tf); g += `<path d="M${(tx - 4).toFixed(1)} 0 H${(tx + 4).toFixed(1)} L${tx.toFixed(1)} 6 Z" fill="var(--ink)"/><line x1="${tx}" x2="${tx}" y1="6" y2="${top + h}" stroke="var(--ink)" stroke-width="1" opacity=".55"/>`; }
    const W = Math.max(w, X(sp) + 1);
    return `<svg width="${W}" height="${top + h + 1}" viewBox="0 0 ${W} ${top + h + 1}" style="display:block;overflow:visible" role="img" aria-label="${gbp(Math.max(0, net))} spent of ${gbp(budget, { whole: true })}${pending ? `, ${gbp(pending)} pending` : ""}">${g}</svg>`;
  }
  const potBar = (p, w, h = 12, extra = {}) => ebar({ w, h, budget: p.budget, net: p.net, pending: p.pending, ink: pc(p.id), upfront: p.upfront, today: true, ...extra });

  /* The month rosette: the whole month's budget as one engraved guilloche ring.
     Same marks as the bar: engraved = spent, dashed = pending, blank = left, crimson outer ring = over, notch = today. */
  function rosette(o) {
    const { size = 260, budget, net, pending = 0, upfront = 0, ink = "var(--p1)", petals = 30, center = "", sub = "", fs, today = true } = o;
    const c = size / 2, R = c - 5, r0 = R * 0.66, mid = (R + r0) / 2, amp = (R - r0) / 2 - .6;
    const used = Math.max(0, net) / budget, pend = (Math.max(0, net) + pending) / budget;
    const pt = (r, a) => [c + r * Math.cos(a), c + r * Math.sin(a)];
    const A = (f) => -Math.PI / 2 + f * 2 * Math.PI;
    const wave = (f0, f1, ph) => { let d = ""; const n = Math.max(2, Math.ceil((f1 - f0) * 420)); for (let i = 0; i <= n; i++) { const f = f0 + (f1 - f0) * i / n, a = A(f); const [x, y] = pt(mid + amp * Math.sin(petals * a + ph), a); d += (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2); } return d; };
    const arc = (r, f0, f1) => { const [x0, y0] = pt(r, A(f0)), [x1, y1] = pt(r, A(Math.min(f1, .9999))); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${f1 - f0 > .5 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
    const sw = size > 150 ? 1 : .8, phases = [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
    let g = phases.map((ph) => `<path d="${wave(0, 1, ph)}" fill="none" stroke="var(--faint-ring)" stroke-width="${sw}"/>`).join("");
    const s1 = Math.min(used, 1);
    if (s1 > 0) g += phases.map((ph) => `<path d="${wave(0, s1, ph)}" fill="none" stroke="${ink}" stroke-width="${sw * 1.35}"/>`).join("");
    if (pend > used && used < 1) g += `<path d="${arc(R + 1.5, used, Math.min(pend, 1))}" fill="none" stroke="${ink}" stroke-width="1.4" stroke-dasharray="3 2.5"/><path d="${arc(r0 - 1.5, used, Math.min(pend, 1))}" fill="none" stroke="${ink}" stroke-width="1.4" stroke-dasharray="3 2.5"/>`;
    if (used > 1) g += `<path d="${arc(R + 3.2, 0, Math.min(used - 1, 1))}" fill="none" stroke="var(--over)" stroke-width="3"/>`;
    g += `<circle cx="${c}" cy="${c}" r="${r0 - 4}" fill="none" stroke="var(--faint-ring)" stroke-width=".8"/>`;
    if (today) {
      const up = Math.min(upfront / budget, 1), tf = up + M.fraction * (1 - up);
      const [tx0, ty0] = pt(r0 - 3, A(tf)), [tx1, ty1] = pt(R + 4.5, A(tf)), [nx, ny] = pt(R + 5, A(tf));
      const nl = pt(R + 11, A(tf - .012)), nr = pt(R + 11, A(tf + .012));
      g += `<line x1="${tx0}" y1="${ty0}" x2="${tx1}" y2="${ty1}" stroke="var(--ink)" stroke-width="1.4"/><path d="M${nx} ${ny} L${nl[0]} ${nl[1]} L${nr[0]} ${nr[1]} Z" fill="var(--ink)"/>`;
    }
    const f = fs || size * .15;
    if (center) g += `<text class="rz-c" x="${c}" y="${c + (sub ? f * .2 : f * .36)}" text-anchor="middle" style="font-size:${f}px;${used > 1 ? "fill:var(--over)" : ""}">${center}</text>`;
    if (sub) g += `<text class="rz-s" x="${c}" y="${c + f * .85}" text-anchor="middle" style="font-size:${Math.max(9, size * .045)}px">${sub}</text>`;
    return `<svg viewBox="-8 -8 ${size + 16} ${size + 16}" width="${size + 16}" height="${size + 16}" style="display:block;flex:none;overflow:visible" role="img" aria-label="${gbp(Math.max(0, net))} of ${gbp(budget, { whole: true })} spent this month; the notch marks day ${M.day} of ${M.days}">${g}</svg>`;
  }
  const monthRosette = (size, extra = {}) => { const t = S.totals; return rosette({ size, budget: t.budget, net: +(t.spent - t.income).toFixed(2), pending: 18.2, upfront: 1250, center: gbp(t.left), sub: "LEFT OF " + gbp(t.budget, { whole: true }), ...extra }); };

  /* engraved wave band: behind page titles and across the top of each pot's note */
  function band(w = 1192, h = 130, col = "var(--p1)", n = 9, cls = "band") {
    let g = "";
    for (let k = 0; k < n; k++) { let d = ""; for (let x = 0; x <= w; x += 6) { const y = h * .5 + Math.sin(x / 38 + k * .7) * (h * .14 + k * h * .017) + Math.sin(x / 151 + k) * h * .1; d += (x ? "L" : "M") + x + " " + y.toFixed(1); } g += `<path d="${d}" fill="none" stroke="${col}" stroke-width=".7"/>`; }
    return `<svg class="${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${g}</svg>`;
  }
  const mark = (s = 30) => `<svg width="${s}" height="${s}" viewBox="0 0 30 30" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map((k) => { let d = ""; for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2, r = 10 + 3.2 * Math.sin(8 * a + k * Math.PI / 3); d += (i ? "L" : "M") + (15 + r * Math.cos(a)).toFixed(2) + " " + (15 + r * Math.sin(a)).toFixed(2); } return `<path d="${d}" fill="none" stroke="currentColor" stroke-width=".7"/>`; }).join("")}</svg>`;

  /* monotone cubic through the points (Fritsch–Carlson): smooth, and never overshoots below zero */
  function smoothD(P) {
    const n = P.length; if (n < 3) return "M" + P.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" L");
    const dx = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = P[i + 1][0] - P[i][0]; m[i] = (P[i + 1][1] - P[i][1]) / dx[i]; }
    const t = [m[0]]; for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2; t[n - 1] = m[n - 2];
    for (let i = 0; i < n - 1; i++) { if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; } const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b; if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; } }
    let d = `M${P[0][0].toFixed(1)} ${P[0][1].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) { const h = dx[i] / 3; d += ` C${(P[i][0] + h).toFixed(1)} ${(P[i][1] + t[i] * h).toFixed(1)} ${(P[i + 1][0] - h).toFixed(1)} ${(P[i + 1][1] - t[i + 1] * h).toFixed(1)} ${P[i + 1][0].toFixed(1)} ${P[i + 1][1].toFixed(1)}`; }
    return d;
  }

  /* engraved line chart: smooth lines, labels in the right gutter */
  function lines({ w, h, series, ymin, ymax, ystep, labels, fmt = (v) => "£" + v.toLocaleString("en-GB"), aria, padR = 58, every = 1 }) {
    const padL = 6, padT = 10, padB = 26, iw = w - padL - padR, ih = h - padT - padB, n = labels.length;
    const X = (i) => padL + (i / (n - 1)) * iw, Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin)) * ih;
    let g = "";
    for (let v = ymin; v <= ymax + 1e-6; v += ystep) g += `<line class="grid" x1="${padL}" x2="${w - padR + 6}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${w}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    for (const s of series) {
      const P = s.vals.map((v, i) => [X(i), Y(v)]);
      g += `<path d="${s.straight ? "M" + P.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" L") : smoothD(P)}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" stroke-linecap="round" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""}/>`;
      if (s.dots) P.forEach(([x, y]) => { g += `<circle cx="${x}" cy="${y}" r="3.6" fill="var(--bg)" stroke="${s.color}" stroke-width="2"/>`; });
      if (s.label) g += `<text x="${X(n - 1) + 6}" y="${Y(s.vals[n - 1]) + (s.ly || 4)}" style="fill:${s.lc || s.color};font-weight:600">${s.label}</text>`;
    }
    labels.forEach((l, i) => { if (i % every === 0 || i === n - 1) g += `<text x="${X(i)}" y="${h - 6}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${l}</text>`; });
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%" style="display:block" role="img" aria-label="${aria}">${g}</svg>`;
  }

  /* donut by category, coloured by pot ink; neighbouring categories in one pot alternate solid and half ink */
  function pie({ size = 168, slices, center, label }) {
    const c = size / 2, R = c - 9, r = R * .6, tot = sum(slices.map((s) => s.v));
    const pt = (rr, a) => `${(c + rr * Math.cos(a)).toFixed(2)} ${(c + rr * Math.sin(a)).toFixed(2)}`;
    let a0 = -Math.PI / 2, g = "";
    for (let k = 0; k < 2; k++) { let d = ""; for (let i = 0; i <= 240; i++) { const a = (i / 240) * Math.PI * 2, rr = R + 5 + 2.2 * Math.sin(36 * a + k * Math.PI); d += (i ? "L" : "M") + pt(rr, a); } g += `<path d="${d}" fill="none" stroke="var(--faint-ring)" stroke-width=".8"/>`; }
    for (const s of slices) {
      const a1 = a0 + (s.v / tot) * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0;
      g += `<path d="M${pt(R, a0)} A${R} ${R} 0 ${big} 1 ${pt(R, a1)} L${pt(r, a1)} A${r} ${r} 0 ${big} 0 ${pt(r, a0)} Z" fill="${s.ink}" fill-opacity="${s.alt ? .5 : 1}" stroke="var(--bg)" stroke-width="1.5"><title>${s.name}: ${gbp(s.v)}</title></path>`;
      a0 = a1;
    }
    g += `<text class="rz-c" x="${c}" y="${c + 2}" text-anchor="middle" style="font-size:${Math.round(size * .125)}px">${center}</text><text x="${c}" y="${c + size * .115}" text-anchor="middle" style="font:500 ${Math.max(10, size * .07)}px var(--sans);fill:var(--ink-3)">${label}</text>`;
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="display:block;overflow:visible" role="img" aria-label="${label} ${center}, by category">${g}</svg>`;
  }
  /* planned and actual slices for Budgeting, grouped by pot */
  function budgetSlices(k) {
    const order = (c) => potOfCat(c).id;
    const grouped = [...S.budgetLines].sort((a, b) => order(a[0]) - order(b[0]));
    let last = 0, alt = false;
    return grouped.filter((r) => r[k] > 0).map((r) => { const id = order(r[0]); alt = id === last ? !alt : false; last = id; return { name: r[0], v: r[k], ink: pc(id), alt }; });
  }

  /* each month stacked by pot against the budget line */
  function stack({ w = 1080, h = 320, sel = 0, totals = true, every = 1 } = {}) {
    const n = 11, padL = 4, padR = totals ? 70 : 52, padT = totals ? 26 : 12, padB = 28, iw = w - padL - padR, ih = h - padT - padB, ymax = 3300;
    const cw = iw / n, bw = cw * (totals ? .58 : .62), Y = (v) => padT + (1 - v / ymax) * ih;
    let g = "", tl = "";
    for (const v of [0, 1000, 2000, 3000]) g += `<line class="grid" x1="${padL}" x2="${w - padR + 8}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${w}" y="${Y(v) + 4}" text-anchor="end">${v ? "£" + v / 1000 + "k" : "£0"}</text>`;
    H.months.forEach((m, i) => {
      const x = padL + i * cw + (cw - bw) / 2; let acc = 0;
      for (const p of S.pots) { const v = H.byCat[p.name][i], y0 = Y(acc), y1 = Y(acc + v); g += `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${(y0 - y1).toFixed(1)}" fill="${pc(p.id)}" fill-opacity="${sel && p.id !== sel ? .7 : 1}" stroke="var(--bg)" stroke-width="1.5"><title>${m}, ${p.name}: £${v}</title></rect>`; if (p.id === sel) g += `<rect x="${(x + 1).toFixed(1)}" y="${(y1 + 1).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${(y0 - y1 - 2).toFixed(1)}" fill="none" stroke="var(--ink)" stroke-width="2"/>`; acc += v; }
      if (totals) tl += `<text class="tot" x="${(x + bw / 2).toFixed(1)}" y="${(Y(acc) - 8).toFixed(1)}" text-anchor="middle" style="${acc > H.budget[i] ? "fill:var(--over)" : ""}">£${acc.toLocaleString("en-GB")}</text>`;
      else if (acc > H.budget[i]) tl += `<circle cx="${(x + bw / 2).toFixed(1)}" cy="${(Y(acc) - 7).toFixed(1)}" r="2.6" fill="var(--over)"/>`;
      if (i % every === 0) tl += `<text x="${(x + bw / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle">${totals ? m : m[0]}</text>`;
    });
    g += `<line x1="${padL}" x2="${w - padR + 8}" y1="${Y(2550)}" y2="${Y(2550)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${w}" y="${Y(2550) + 4}" text-anchor="end" style="fill:var(--ink);font-weight:600">Budget</text>` + tl;
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" width="100%" style="display:block" role="img" aria-label="Spending each month, stacked by pot, against the £2,550 budget">${g}</svg>`;
  }

  /* Eating out by merchant, for the itemised drilldown (synthetic) */
  const EO = { Dishoom: [64, 0, 58, 64, 0, 72, 64, 128, 0, 58, 64], Kricket: [0, 52, 0, 48, 52, 0, 52, 104, 0, 0, 52], Deliveroo: [27, 55, 27, 0, 82, 27, 55, 55, 27, 55, 27], "Pret A Manger": [31, 28, 35, 33, 30, 34, 29, 36, 32, 31, 35] };
  const EOstyles = [["var(--p3)", ""], ["var(--p3)", "6 4"], ["var(--ink-2)", ""], ["var(--ink-2)", "2 3"]];
  const saved = H.months.map((m, i) => H.income[i] - H.spend[i]);
  const year = (() => {
    const out = sum(H.spend), inn = sum(H.income), s = inn - out, n = H.months.length;
    const hi = H.spend.indexOf(Math.max(...H.spend)), lo = H.spend.indexOf(Math.min(...H.spend));
    const w = (v) => "£" + Math.round(v).toLocaleString("en-GB");
    return { saved: w(s), avgSaved: w(s / n), avgOut: w(out / n), avgIn: w(inn / n), over: `${H.spend.filter((v, i) => v > H.budget[i]).length} of ${n}`, high: `${H.months[hi]}, ${w(H.spend[hi])}`, low: `${H.months[lo]}, ${w(H.spend[lo])}` };
  })();
  const potNotes = { 2: "Tesco £18.20 · pending", 3: "Pret £4.85 · today", 5: "Ryman £12.50 · today" };

  return { S, gbp, M, H, pc, pk, potOfCat, potByName, ST, status, sum, signs, ebar, potBar, rosette, monthRosette, band, mark, smoothD, lines, pie, budgetSlices, stack, EO, EOstyles, saved, year, potNotes };
})();
