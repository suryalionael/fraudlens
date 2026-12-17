/* Instrument panel: a small, dependency-free SVG chart kit shared by the
   project dashboards. Every chart re-renders from data + state, sizes to its
   container, exposes marks to the keyboard, and reports values in a tooltip. */
(() => {
  "use strict";
  const SVG = "http://www.w3.org/2000/svg";

  /* ---------- formatting ---------- */
  const nf = (d = 0) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmt = {
    int: (v) => nf(0).format(Math.round(v)),
    num: (v, d = 1) => nf(d).format(v),
    pct: (v, d = 1) => nf(d).format(v * 100) + "%",
    pp: (v, d = 1) => (v >= 0 ? "+" : "−") + nf(d).format(Math.abs(v * 100)) + " pts",
    money: (v, d = 0) => (v < 0 ? "−$" : "$") + nf(d).format(Math.abs(v)),
    compact: (v) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v),
    mult: (v) => nf(1).format(v) + "×",
  };

  /* ---------- dom helpers ---------- */
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }
  function s(tag, attrs = {}, ...kids) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid) el.append(kid);
    return el;
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  /* ---------- tooltip ---------- */
  let tipEl;
  function tip(evt, title, rows = []) {
    if (!tipEl) { tipEl = h("div", { class: "tip", role: "status", "aria-live": "polite" }); document.body.append(tipEl); }
    tipEl.innerHTML = `<div class="t">${esc(title)}</div>` + rows.map(([k, v, sw]) =>
      `<div class="r"><span>${sw ? `<i class="sw" style="background:${sw}"></i>` : ""}${esc(k)}</span><span class="num">${esc(v)}</span></div>`).join("");
    let x, y;
    if (evt && "clientX" in evt && evt.clientX) { x = evt.clientX; y = evt.clientY; }
    else if (evt && evt.target && evt.target.getBoundingClientRect) { const r = evt.target.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top; }
    else { x = 0; y = 0; }
    tipEl.classList.add("on");
    const tw = tipEl.offsetWidth, th = tipEl.offsetHeight;
    let left = x + 14, top = y - th - 12;
    if (left + tw > innerWidth - 8) left = x - tw - 14;
    if (top < 60) top = y + 18;
    tipEl.style.left = Math.max(8, left) + "px";
    tipEl.style.top = top + "px";
  }
  const untip = () => tipEl && tipEl.classList.remove("on");
  addEventListener("scroll", untip, { passive: true });

  /* ---------- scales ---------- */
  function linear([d0, d1], [r0, r1]) {
    const f = (v) => (d1 === d0 ? (r0 + r1) / 2 : r0 + ((v - d0) / (d1 - d0)) * (r1 - r0));
    f.invert = (p) => d0 + ((p - r0) / (r1 - r0)) * (d1 - d0);
    return f;
  }
  function niceStep(span, count) {
    const raw = span / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n >= 7.5 ? 10 : n >= 3.5 ? 5 : n >= 1.5 ? 2 : 1) * mag;
  }
  function ticks(min, max, count = 5) {
    if (max === min) return [min];
    const step = niceStep(max - min, count);
    const out = [];
    for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  function niceMax(max, count = 5) { const st = niceStep(max, count); return Math.ceil(max / st) * st; }

  /* ---------- colour ---------- */
  const css = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();
  function hexToRgb(hex) {
    hex = hex.replace("#", "");
    if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
    const n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return "#" + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }
  /** sequential ramp from quiet ink to the page accent */
  function ramp(t, from = "#1c1c21") { return mix(from, css("--accent"), Math.max(0, Math.min(1, t))); }
  function neutralRamp(t) { return mix("#1c1c21", "#b9b9c1", Math.max(0, Math.min(1, t))); }

  /* ---------- mounting ---------- */
  function mount(node, render) {
    let w = 0, raf = 0;
    const run = () => { const nw = Math.floor(node.clientWidth); if (nw > 0) { w = nw; untip(); render(w); } };
    const ro = new ResizeObserver(() => { const nw = Math.floor(node.clientWidth); if (nw && nw !== w) { cancelAnimationFrame(raf); raf = requestAnimationFrame(run); } });
    ro.observe(node);
    addEventListener("panel:redraw", run);
    run();
    return { redraw: run };
  }

  function store(initial) {
    let state = { ...initial };
    const subs = new Set();
    return {
      get: () => state,
      set(patch) { state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }; subs.forEach((f) => f(state)); },
      sub(f) { subs.add(f); return () => subs.delete(f); },
    };
  }

  /* ---------- controls ---------- */
  /** segmented control; value null means "All" */
  function seg(container, { label, options, value, onChange, all = "All" }) {
    const group = h("div", { class: "fgroup", role: "group", "aria-label": label });
    if (label) group.append(h("span", { class: "flabel" }, label));
    const wrap = h("div", { class: "seg" });
    const opts = all ? [{ value: null, label: all }, ...options] : options;
    const btns = opts.map((o) => {
      const b = h("button", { type: "button", "aria-pressed": String(o.value === value), onclick: () => onChange(o.value) }, o.label);
      b._v = o.value;
      wrap.append(b);
      return b;
    });
    group.append(wrap);
    container.append(group);
    return (v) => btns.forEach((b) => b.setAttribute("aria-pressed", String(b._v === v)));
  }
  function select(container, { label, options, value, onChange, id }) {
    const group = h("div", { class: "fgroup" });
    const sid = id || "s" + Math.random().toString(36).slice(2, 8);
    group.append(h("label", { class: "flabel", for: sid }, label));
    const sel = h("select", { class: "select", id: sid, onchange: (e) => onChange(e.target.value === "" ? null : e.target.value) },
      options.map((o) => h("option", { value: o.value == null ? "" : o.value, selected: o.value === value }, o.label)));
    group.append(sel);
    container.append(group);
    return (v) => { sel.value = v == null ? "" : v; };
  }

  /* ---------- charts ---------- */
  const empty = (node, title, body) => { node.replaceChildren(h("div", { class: "empty" }, h("div", {}, h("b", {}, title), body || ""))); };

  /** horizontal bars with labels on the left, values at bar end */
  function hbars(node, opt) {
    const { rowH = 28, labelW = 150, fmt: f = fmt.num, max, onClick, valueW = 64, title = "" } = opt;
    return mount(node, (W) => {
      const data = opt.data();
      if (!data.length) return empty(node, "No rows match these filters", "Widen a filter to see this chart.");
      const stack = W < 520 && labelW > W * 0.3; // narrow: label sits above its bar
      const lw = stack ? 0 : Math.min(labelW, W * 0.42);
      const rh = stack ? Math.max(rowH, 22) + 16 : rowH;
      const top = opt.refLine != null ? 18 : 0;
      const H = top + data.length * rh;
      const vmax = max ?? Math.max(...data.map((d) => d.value), 1e-9);
      const x = linear([0, vmax], [0, Math.max(10, W - lw - valueW)]);
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": title });
      if (opt.refLine != null) {
        const rx = lw + x(opt.refLine);
        svg.append(s("line", { class: "cross", x1: rx, x2: rx, y1: top - 4, y2: H }));
        if (opt.refLabel) svg.append(s("text", { x: Math.min(rx, W - 4), y: 10, "text-anchor": rx > W - 90 ? "end" : "middle", text: opt.refLabel }));
      }
      data.forEach((d, i) => {
        const y0 = top + i * rh;
        const y = stack ? y0 + 16 : y0;
        const rowH = stack ? rh - 16 : rh;
        const cls = d.hit ? "hit" : d.dim ? "dim" : "";
        svg.append(s("text", { class: "label " + (d.hit ? "hit" : ""), x: 0, y: stack ? y0 + 14 : y + rowH / 2 + 4, text: d.label }));
        const bw = Math.max(1, x(d.value));
        const rect = s("rect", {
          class: "mark " + cls, x: lw, y: y + 7, width: bw, height: rowH - 14, rx: 1.5,
          tabindex: 0, role: "img", "aria-label": `${d.label}: ${d.display ?? f(d.value)}${d.sub ? ", " + d.sub : ""}`,
          style: onClick ? "cursor:pointer" : null,
        });
        const show = (e) => tip(e, d.label, [[opt.valueLabel || "Value", d.display ?? f(d.value)], ...(d.rows || [])]);
        rect.addEventListener("pointermove", show);
        rect.addEventListener("pointerleave", untip);
        rect.addEventListener("focus", show);
        rect.addEventListener("blur", untip);
        if (onClick) {
          rect.addEventListener("click", () => onClick(d));
          rect.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(d); } });
        }
        svg.append(rect);
        const rx = opt.refLine != null ? lw + x(opt.refLine) : -1;
        const label = String(d.display ?? f(d.value));
        const vx = rx > lw + bw - 2 && rx < lw + bw + 14 + label.length * 7 ? rx + 6 : lw + bw + 8;
        svg.append(s("text", { class: "val " + (d.hit ? "hit" : ""), x: vx, y: y + rowH / 2 + 4, text: label }));
      });
      node.replaceChildren(svg);
    });
  }

  /** vertical columns, e.g. histograms or ordered categories */
  function columns(node, opt) {
    const { height = 220, fmt: f = fmt.num, yFmt = f, xLabel = (d) => d.label, every = 1, onClick, title = "" } = opt;
    return mount(node, (W) => {
      const data = opt.data();
      if (!data.length) return empty(node, "No rows match these filters", "Widen a filter to see this chart.");
      const m = { t: 10, r: 4, b: 26, l: 44 };
      const vmax = niceMax(opt.max ?? Math.max(...data.map((d) => d.value), 1e-9), 4);
      const y = linear([0, vmax], [height - m.b, m.t]);
      const bw = (W - m.l - m.r) / data.length;
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${height}`, height, role: "img", "aria-label": title });
      for (const t of ticks(0, vmax, 4)) {
        svg.append(s("line", { class: "grid-line", x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }));
        svg.append(s("text", { x: m.l - 8, y: y(t) + 4, "text-anchor": "end", text: yFmt(t) }));
      }
      data.forEach((d, i) => {
        const x0 = m.l + i * bw;
        const gap = Math.min(4, bw * 0.18);
        const r = s("rect", {
          class: "mark " + (d.hit ? "hit" : d.dim ? "dim" : ""), x: x0 + gap / 2, y: y(d.value), width: Math.max(1, bw - gap), height: Math.max(0, y(0) - y(d.value)),
          tabindex: 0, role: "img", "aria-label": `${d.label}: ${f(d.value)}`, style: onClick ? "cursor:pointer" : null,
        });
        const show = (e) => tip(e, d.tipTitle || d.label, [[opt.valueLabel || "Value", f(d.value)], ...(d.rows || [])]);
        r.addEventListener("pointermove", show); r.addEventListener("pointerleave", untip);
        r.addEventListener("focus", show); r.addEventListener("blur", untip);
        if (onClick) r.addEventListener("click", () => onClick(d));
        svg.append(r);
        if (i % every === 0) svg.append(s("text", { x: x0 + bw / 2, y: height - 8, "text-anchor": "middle", text: xLabel(d, i) }));
      });
      svg.append(s("line", { class: "axis-line", x1: m.l, x2: W - m.r, y1: y(0), y2: y(0) }));
      node.replaceChildren(svg);
    });
  }

  /** multi-series line chart with crosshair tooltip and leader-line notes */
  function line(node, opt) {
    const { height = 260, xFmt = (v) => v, yFmt = fmt.num, title = "" } = opt;
    return mount(node, (W) => {
      const series = opt.series();
      const pts = series.flatMap((s) => s.data);
      if (!pts.length) return empty(node, "No rows match these filters", "Widen a filter to see this chart.");
      const m = { t: opt.spanLabel ? 26 : 14, r: opt.right ?? 16, b: 28, l: opt.left ?? 48 };
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y).concat(series.flatMap((s) => (s.lo || []).concat(s.hi || [])));
      const x0 = opt.xMin ?? Math.min(...xs), x1 = opt.xMax ?? Math.max(...xs);
      const yMaxO = typeof opt.yMax === "function" ? opt.yMax() : opt.yMax;
      let y0 = opt.yMin ?? Math.min(0, ...ys), y1 = yMaxO ?? niceMax(Math.max(...ys), 4);
      const x = linear([x0, x1], [m.l, W - m.r]);
      const y = linear([y0, y1], [height - m.b, m.t]);
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${height}`, height, role: "img", "aria-label": title });
      for (const t of opt.yTicks || ticks(y0, y1, 4)) {
        svg.append(s("line", { class: "grid-line", x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }));
        svg.append(s("text", { x: m.l - 8, y: y(t) + 4, "text-anchor": "end", text: yFmt(t) }));
      }
      const xt = opt.xTicks ? opt.xTicks(W) : ticks(x0, x1, Math.max(2, Math.floor(W / 110)));
      for (const t of xt) svg.append(s("text", { x: x(t), y: height - 8, "text-anchor": "middle", text: xFmt(t) }));
      svg.append(s("line", { class: "axis-line", x1: m.l, x2: W - m.r, y1: y(y0), y2: y(y0) }));
      if (opt.span) { // highlighted x-range (e.g. "first year")
        const [a, b] = opt.span;
        svg.append(s("rect", { x: x(a), y: m.t, width: x(b) - x(a), height: y(y0) - m.t, fill: opt.spanNeutral ? css("--paper") : css("--accent"), opacity: opt.spanNeutral ? 0.04 : 0.07 }));
        if (opt.spanLabel) { svg.append(s("line", { class: "cross", x1: x(a), x2: x(b), y1: m.t - 8, y2: m.t - 8 })); svg.append(s("text", { x: x(a), y: m.t - 13, text: opt.spanLabel })); }
      }
      for (const se of series) {
        if (se.band) { // uncertainty band: se.band = [{x, lo, hi}]
          const d = se.band.map((p, i) => `${i ? "L" : "M"}${x(p.x)},${y(p.hi)}`).join("") +
            se.band.slice().reverse().map((p) => `L${x(p.x)},${y(p.lo)}`).join("") + "Z";
          svg.append(s("path", { d, class: "area " + (se.hit ? "" : "neutral") }));
        }
        if (se.area) {
          const d = se.data.map((p, i) => `${i ? "L" : "M"}${x(p.x)},${y(p.y)}`).join("") + `L${x(se.data.at(-1).x)},${y(y0)}L${x(se.data[0].x)},${y(y0)}Z`;
          svg.append(s("path", { d, class: "area " + (se.hit ? "" : "neutral") }));
        }
        const d = se.data.map((p, i) => `${i && !(se.gap && p.gap) ? "L" : "M"}${x(p.x)},${y(p.y)}`).join("");
        svg.append(s("path", { d, class: `line ${se.hit ? "hit" : ""} ${se.dash ? "dash" : ""}`, style: se.color ? `stroke:${se.color}` : null }));
      }
      for (const n of opt.notes ? opt.notes(x, y) : []) { // leader-line annotation pinned to a data point
        const tx = x(n.x) + (n.dx ?? 30), ty = y(n.y) + (n.dy ?? -30);
        const anchor = (n.dx ?? 30) < 0 ? "end" : "start";
        svg.append(s("circle", { cx: x(n.x), cy: y(n.y), r: 3.5, class: "dotm", stroke: n.hit === false ? css("--paper-2") : css("--accent") }));
        svg.append(s("path", { class: "note-line", d: `M${x(n.x)},${y(n.y)}L${tx},${ty}L${tx + (anchor === "end" ? -6 : 6)},${ty}` }));
        const lines = String(n.text).split("\n");
        lines.forEach((ln, i) => svg.append(s("text", { class: "note", x: tx + (anchor === "end" ? -10 : 10), y: ty + 4 + i * 15, "text-anchor": anchor, text: ln })));
      }
      // crosshair
      const cross = s("line", { class: "cross", y1: m.t, y2: y(y0), visibility: "hidden" });
      const dots = series.map((se) => s("circle", { r: 3.5, class: "dotm", stroke: se.hit ? css("--accent") : se.color || css("--data-3"), visibility: "hidden" }));
      svg.append(cross, ...dots);
      const xsU = [...new Set(series[0].data.map((p) => p.x))];
      const hr = s("rect", { class: "hover-rect", x: m.l, y: m.t, width: W - m.l - m.r, height: y(y0) - m.t, tabindex: 0, "aria-label": title + ". Use left and right arrow keys to read values." });
      let ki = xsU.length - 1;
      const showAt = (xv, evt) => {
        cross.setAttribute("x1", x(xv)); cross.setAttribute("x2", x(xv)); cross.setAttribute("visibility", "visible");
        const rows = [];
        series.forEach((se, i) => {
          const p = se.data.find((q) => q.x === xv);
          if (!p) { dots[i].setAttribute("visibility", "hidden"); return; }
          dots[i].setAttribute("cx", x(p.x)); dots[i].setAttribute("cy", y(p.y)); dots[i].setAttribute("visibility", "visible");
          rows.push([se.name, (se.fmt || yFmt)(p.y), se.hit ? css("--accent") : se.color || css("--data-3")]);
          if (opt.extraRows) rows.push(...opt.extraRows(se, p));
        });
        const bb = svg.getBoundingClientRect();
        tip(evt && evt.clientX ? evt : { clientX: bb.left + (x(xv) / W) * bb.width, clientY: bb.top + 20 }, xFmt(xv, true), rows);
      };
      const hide = () => { cross.setAttribute("visibility", "hidden"); dots.forEach((d) => d.setAttribute("visibility", "hidden")); untip(); };
      hr.addEventListener("pointermove", (e) => {
        const bb = svg.getBoundingClientRect();
        const xv = x.invert(((e.clientX - bb.left) / bb.width) * W);
        let best = xsU[0];
        for (const v of xsU) if (Math.abs(v - xv) < Math.abs(best - xv)) best = v;
        ki = xsU.indexOf(best);
        showAt(best, e);
      });
      hr.addEventListener("pointerleave", hide);
      hr.addEventListener("blur", hide);
      hr.addEventListener("focus", () => showAt(xsU[ki]));
      hr.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") ki = Math.min(xsU.length - 1, ki + 1);
        else if (e.key === "ArrowLeft") ki = Math.max(0, ki - 1);
        else return;
        e.preventDefault(); showAt(xsU[ki]);
      });
      svg.append(hr);
      node.replaceChildren(svg);
    });
  }

  /** scatter with optional least-squares line, point labels and leader notes */
  function scatter(node, opt) {
    const { height = 300, xFmt = fmt.num, yFmt = fmt.num, title = "" } = opt;
    return mount(node, (W) => {
      const pts = opt.data();
      if (!pts.length) return empty(node, "No rows match these filters", "Widen a filter to see this chart.");
      const m = { t: 12, r: 16, b: 34, l: 48 };
      const x0 = opt.xMin ?? Math.min(...pts.map((p) => p.x)), x1 = opt.xMax ?? Math.max(...pts.map((p) => p.x));
      const y0 = opt.yMin ?? 0, y1 = opt.yMax ?? niceMax(Math.max(...pts.map((p) => p.y)), 4);
      const x = linear([x0, x1], [m.l, W - m.r]), y = linear([y0, y1], [height - m.b, m.t]);
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${height}`, height, role: "img", "aria-label": title });
      for (const t of ticks(y0, y1, 4)) {
        svg.append(s("line", { class: "grid-line", x1: m.l, x2: W - m.r, y1: y(t), y2: y(t) }));
        svg.append(s("text", { x: m.l - 8, y: y(t) + 4, "text-anchor": "end", text: yFmt(t) }));
      }
      for (const t of ticks(x0, x1, Math.max(2, Math.floor(W / 120)))) svg.append(s("text", { x: x(t), y: height - 16, "text-anchor": "middle", text: xFmt(t) }));
      if (opt.xLabel) svg.append(s("text", { x: W - m.r, y: height - 2, "text-anchor": "end", text: opt.xLabel }));
      if (opt.yLabel) svg.append(s("text", { x: m.l, y: m.t - 2, text: opt.yLabel }));
      svg.append(s("line", { class: "axis-line", x1: m.l, x2: W - m.r, y1: y(y0), y2: y(y0) }));
      if (opt.fit) {
        const n = pts.length, mx = pts.reduce((a, p) => a + p.x, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
        const b = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
        const a = my - b * mx;
        svg.append(s("line", { class: "cross", x1: x(x0), x2: x(x1), y1: y(a + b * x0), y2: y(a + b * x1) }));
      }
      const order = pts.slice().sort((a, b) => (a.hit ? 1 : 0) - (b.hit ? 1 : 0));
      for (const p of order) {
        const c = s("circle", { cx: x(p.x), cy: y(p.y), r: p.r ?? 5, class: "mark " + (p.hit ? "hit" : p.dim ? "dim" : ""), tabindex: 0, role: "img",
          "aria-label": `${p.label}: ${xFmt(p.x)}, ${yFmt(p.y)}`, style: (p.hollow ? "fill:var(--ink);stroke-width:1.5;stroke:" + (p.hit ? "var(--accent)" : "var(--data-3)") + ";" : "") + (opt.onClick ? "cursor:pointer" : "") });
        if (p.sel) svg.append(s("circle", { cx: x(p.x), cy: y(p.y), r: (p.r ?? 5) + 4, fill: "none", stroke: css("--paper"), "stroke-width": 1.25 }));
        const show = (e) => tip(e, p.label, p.rows || [[opt.xName || "x", xFmt(p.x)], [opt.yName || "y", yFmt(p.y)]]);
        c.addEventListener("pointermove", show); c.addEventListener("pointerleave", untip);
        c.addEventListener("focus", show); c.addEventListener("blur", untip);
        if (opt.onClick) { c.addEventListener("click", () => opt.onClick(p)); c.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); opt.onClick(p); } }); }
        svg.append(c);
        if (p.tag) svg.append(s("text", { class: "label" + (p.hit ? " hit" : ""), x: x(p.x) + (p.tagLeft ? -9 : 9), y: y(p.y) + 4, "text-anchor": p.tagLeft ? "end" : "start", text: p.tag }));
      }
      for (const n of opt.notes ? opt.notes(x, y) : []) {
        const tx = x(n.x) + (n.dx ?? 30), ty = y(n.y) + (n.dy ?? -30), anchor = (n.dx ?? 30) < 0 ? "end" : "start";
        svg.append(s("path", { class: "note-line", d: `M${x(n.x)},${y(n.y)}L${tx},${ty}L${tx + (anchor === "end" ? -6 : 6)},${ty}` }));
        String(n.text).split("\n").forEach((ln, i) => svg.append(s("text", { class: "note", x: tx + (anchor === "end" ? -10 : 10), y: ty + 4 + i * 15, "text-anchor": anchor, text: ln })));
      }
      node.replaceChildren(svg);
    });
  }

  /** heatmap grid: rows x cols */
  function heat(node, opt) {
    const { cellH = 22, labelW = 90, fmt: f = fmt.num, title = "", colEvery = 1 } = opt;
    return mount(node, (W) => {
      const { rows, cols, value, color, hit } = opt.data();
      const m = { t: 4, b: 24, l: Math.min(labelW, W * 0.3) };
      const cw = (W - m.l) / cols.length;
      const H = m.t + rows.length * cellH + m.b;
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": title });
      rows.forEach((r, ri) => {
        svg.append(s("text", { class: "label", x: 0, y: m.t + ri * cellH + cellH / 2 + 4, text: r }));
        cols.forEach((c, ci) => {
          const v = value(ri, ci);
          const rect = s("rect", { class: "cell", x: m.l + ci * cw + 0.5, y: m.t + ri * cellH + 0.5, width: Math.max(0, cw - 1), height: cellH - 1, fill: v == null ? "#141417" : color(v, ri, ci), tabindex: ci === 0 ? 0 : -1, "aria-label": `${r}, ${c}: ${v == null ? "no data" : f(v)}` });
          const show = (e) => tip(e, `${r} · ${c}`, [[opt.valueLabel || "Value", v == null ? "—" : f(v)], ...(opt.rowsFor ? opt.rowsFor(ri, ci) : [])]);
          rect.addEventListener("pointermove", show); rect.addEventListener("pointerleave", untip);
          rect.addEventListener("focus", show); rect.addEventListener("blur", untip);
          if (opt.onClick) { rect.style.cursor = "pointer"; rect.addEventListener("click", () => opt.onClick(ri, ci)); rect.addEventListener("keydown", (e) => { if (e.key === "Enter") opt.onClick(ri, ci); }); }
          svg.append(rect);
          if (hit && hit(ri, ci)) svg.append(s("rect", { x: m.l + ci * cw + 1.5, y: m.t + ri * cellH + 1.5, width: Math.max(0, cw - 3), height: cellH - 3, fill: "none", stroke: css("--paper"), "stroke-width": 1, "pointer-events": "none" }));
        });
      });
      cols.forEach((c, ci) => { if (ci % colEvery === 0) svg.append(s("text", { x: m.l + ci * cw + cw / 2, y: H - 8, "text-anchor": "middle", text: c })); });
      node.replaceChildren(svg);
    });
  }

  /** choropleth from GeoJSON (equirectangular, cos-lat corrected, fit to box) */
  function geo(node, opt) {
    const { height = 360, title = "" } = opt;
    let cache;
    return mount(node, (W) => {
      const feats = opt.features();
      if (!cache) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        const each = (g, fn) => { const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates; polys.forEach((p) => p.forEach((ring) => ring.forEach(fn))); };
        feats.forEach((f) => each(f.geometry, ([lx, ly]) => { minX = Math.min(minX, lx); maxX = Math.max(maxX, lx); minY = Math.min(minY, ly); maxY = Math.max(maxY, ly); }));
        cache = { minX, minY, maxX, maxY, k: Math.cos((((minY + maxY) / 2) * Math.PI) / 180), each };
      }
      const { minX, minY, maxX, maxY, k } = cache;
      const H = Math.min(height, Math.round(((maxY - minY) / ((maxX - minX) * k)) * W) + 8);
      const sc = Math.min((W - 4) / ((maxX - minX) * k), (H - 4) / (maxY - minY));
      const ox = (W - (maxX - minX) * k * sc) / 2, oy = (H - (maxY - minY) * sc) / 2;
      const P = ([lx, ly]) => `${(ox + (lx - minX) * k * sc).toFixed(1)},${(oy + (maxY - ly) * sc).toFixed(1)}`;
      const svg = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": title });
      for (const f of feats) {
        const g = f.geometry;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
        const d = polys.map((p) => p.map((ring) => "M" + ring.map(P).join("L") + "Z").join("")).join("");
        const sel = opt.selected && opt.selected(f);
        const path = s("path", { d, class: "geo" + (sel ? " sel" : ""), fill: opt.color(f), tabindex: 0, role: "button", "aria-label": opt.label(f) });
        const show = (e) => tip(e, opt.name(f), opt.rows(f));
        path.addEventListener("pointermove", show); path.addEventListener("pointerleave", untip);
        path.addEventListener("focus", show); path.addEventListener("blur", untip);
        if (opt.onClick) {
          path.addEventListener("click", () => opt.onClick(f));
          path.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); opt.onClick(f); } });
        }
        svg.append(path);
      }
      // selected outline on top
      node.replaceChildren(svg);
    });
  }

  /** sortable table with optional inline bars */
  function table(node, opt) {
    let sortKey = opt.sort?.key, dir = opt.sort?.dir ?? -1;
    const wrap = h("div", { class: "tbl-wrap", style: opt.maxH ? `max-height:${opt.maxH}px` : null });
    node.replaceChildren(wrap);
    function render() {
      let rows = opt.rows().slice();
      if (sortKey) {
        const c = opt.columns.find((c) => c.key === sortKey);
        const val = c.sortVal || ((r) => r[sortKey]);
        rows.sort((a, b) => { const A = val(a), B = val(b); return (A > B ? 1 : A < B ? -1 : 0) * dir; });
      }
      if (opt.limit) rows = rows.slice(0, opt.limit);
      if (!rows.length) return empty(wrap, "No rows match these filters", "Widen a filter to see rows.");
      const t = h("table", { class: "tbl" });
      const tr = h("tr");
      for (const c of opt.columns) {
        const th = h("th", { class: (c.num ? "r" : "") + (c.narrow === false ? " wide-only" : ""), scope: "col", "aria-sort": c.key === sortKey ? (dir > 0 ? "ascending" : "descending") : null },
          h("button", { type: "button", onclick: () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = c.num ? -1 : 1; } render(); } }, c.label + (c.key === sortKey ? (dir > 0 ? " ↑" : " ↓") : "")));
        tr.append(th);
      }
      t.append(h("thead", {}, tr));
      const tb = h("tbody");
      const maxes = {};
      for (const c of opt.columns) if (c.bar) maxes[c.key] = Math.max(...rows.map((r) => Math.abs(r[c.key])), 1e-9);
      for (const r of rows) {
        const row = h("tr", { class: [opt.hit && opt.hit(r) ? "hit" : "", opt.selected && opt.selected(r) ? "sel" : ""].join(" "), style: opt.onRow ? "cursor:pointer" : null, onclick: opt.onRow ? () => opt.onRow(r) : null });
        for (const c of opt.columns) {
          const v = r[c.key];
          const text = c.fmt ? c.fmt(v, r) : v;
          if (c.bar) row.append(h("td", { class: "barcell num r" }, h("div", { class: "bc" }, h("span", { class: "bt" }, h("i", { style: `width:${Math.max(2, (Math.abs(v) / maxes[c.key]) * 100)}%` })), h("span", {}, text))));
          else if (c.html) { const td = h("td", { class: (c.num ? "num r" : "") + (c.narrow === false ? " wide-only" : "") }); td.innerHTML = text; row.append(td); }
          else row.append(h("td", { class: (c.num ? "num r" : "") + (c.narrow === false ? " wide-only" : "") }, text));
        }
        tb.append(row);
      }
      t.append(tb);
      wrap.replaceChildren(t);
    }
    render();
    addEventListener("panel:redraw", render);
    return { redraw: render };
  }

  /* ---------- routing between Dashboard and Methods ---------- */
  function route() {
    const views = { dashboard: document.getElementById("view-dashboard"), methods: document.getElementById("view-methods") };
    const apply = () => {
      const v = location.hash === "#methods" || location.hash.startsWith("#m-") ? "methods" : "dashboard";
      for (const [k, el] of Object.entries(views)) if (el) el.hidden = k !== v;
      document.querySelectorAll(".tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.view === v ? "page" : "false"));
      if (location.hash.startsWith("#m-")) document.getElementById(location.hash.slice(1))?.scrollIntoView();
      else if (v === "methods" || location.hash === "#dashboard") scrollTo(0, 0);
      untip();
    };
    addEventListener("hashchange", apply);
    apply();
    return apply;
  }

  async function load(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error(`${url} returned ${r.status}`);
    return r.json();
  }
  function fail(err) {
    console.error(err);
    const main = document.getElementById("view-dashboard") || document.body;
    main.replaceChildren(h("div", { class: "err" }, h("h2", {}, "The data didn’t load"), h("p", {}, "Reload the page. If it keeps failing, the source repo has the same numbers in its README.")));
  }

  window.P = { fmt, h, s, tip, untip, linear, ticks, niceMax, ramp, neutralRamp, mix, css, mount, store, seg, select, hbars, columns, line, scatter, heat, geo, table, route, load, fail, empty };
})();
