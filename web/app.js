/* FraudLens: what a fraud pipeline finds when the labels hold one pattern. */
(async () => {
  const { fmt, h } = P;
  let D;
  try { D = await P.load("data/fraud.json"); } catch (e) { return P.fail(e); }
  P.route();
  document.getElementById("gen").textContent = "Data built " + D.generated;

  const E = D.eval;
  const M = Object.fromEntries(E.models.map((m) => [m.name, m]));
  const RULE = "Rule: not a first transaction", RAND = "Random order";
  const best = E.models.filter((m) => m.name !== RULE && m.name !== RAND).sort((a, b) => b.prAuc - a.prAuc)[0];
  const DIMS = ["merchant_category", "location", "payment_channel", "transaction_type", "device_used", "sender_persona", "hour", "first_tx"];
  const store = P.store({ dim: "merchant_category", metric: "precision" });

  /* ---------- filters ---------- */
  const fb = document.getElementById("filters");
  const setDim = P.seg(fb, { label: "Break fraud rate down by", all: null, options: DIMS.map((k) => ({ value: k, label: D.dims[k].label })), value: store.get().dim, onChange: (v) => store.set({ dim: v }) });
  const setMetric = P.seg(document.getElementById("f-models"), { all: null, options: [{ value: "precision", label: "Precision" }, { value: "recall", label: "Recall" }], value: "precision", onChange: (v) => store.set({ metric: v }) });

  /* ---------- ledger ---------- */
  const ledger = document.getElementById("ledger");
  const L = (label, value, small, hit) => ledger.append(h("div", {}, h("dt", {}, label), h("dd", { class: hit ? "hit" : "" }, value), h("small", {}, small)));
  L("Transactions (synthetic)", fmt.compact(D.n), `${fmt.int(D.fraud)} labelled fraud`);
  L("Fraud base rate", fmt.pct(D.rate, 2), "random ranking scores this");
  L(`Best model, ${best.name}`, "PR-AUC " + best.prAuc.toFixed(3), `ROC-AUC ${best.rocAuc.toFixed(2)} on ${fmt.compact(E.test)} held-out rows`);
  L("One-line rule", "PR-AUC " + M[RULE].prAuc.toFixed(3), "“not the sender's first transaction”", true);

  /* ---------- fraud rate by dimension ---------- */
  P.hbars(document.getElementById("v-dim"), {
    labelW: 200, rowH: 21, max: 0.05, valueW: 64, refLine: D.rate, refLabel: `overall ${fmt.pct(D.rate, 2)}`,
    valueLabel: "Fraud rate", title: "Fraud rate by category",
    data: () => {
      const d = D.dims[store.get().dim];
      // long lists show both ends: the spread is the point, and the middle repeats the line
      const rows = d.rows.length > 14 ? [...d.rows.slice(0, 7), ...d.rows.slice(-7)] : d.rows;
      return rows.map((r) => ({ label: r.k, value: r.r, display: fmt.pct(r.r, 2), hit: r.k === "Returning sender",
        rows: [["Transactions", fmt.int(r.n)], ["Fraud rate", fmt.pct(r.r, 3)]] }));
    },
  });

  /* ---------- the rule ---------- */
  const [first, ret] = D.firstTx;
  P.hbars(document.getElementById("v-rule"), {
    labelW: 190, rowH: 40, max: 0.05, valueW: 64, valueLabel: "Fraud rate", title: "Fraud rate by sender history",
    data: () => D.firstTx.map((r) => ({ label: r.k, value: r.r, display: fmt.pct(r.r, 2), hit: r.k === "Returning sender",
      rows: [["Transactions", fmt.int(r.n)], ["On a new device", fmt.pct(r.newDevice, 0)]] })),
  });
  const ft = Object.fromEntries(D.fraudTypes.map((t) => [t.k, t.n]));
  document.getElementById("kv-rule").innerHTML = `
    <dt>First transactions</dt><dd>${fmt.int(first.n)} · ${fmt.int(Math.round(first.r * first.n))} fraud</dd>
    <dt>Returning senders</dt><dd class="hit">${fmt.int(ret.n)} · ${fmt.pct(ret.r, 2)}</dd>
    <dt>Account takeover</dt><dd>${fmt.int(ft["Account Takeover"])}</dd>
    <dt>Identity fraud</dt><dd>${fmt.int(ft["Identity Fraud"])}</dd>`;
  document.getElementById("r-rule").innerHTML = `Not one of the ${fmt.compact(first.n)} first transactions is labelled fraud. Every returning-sender transaction shares the same <b>${fmt.pct(ret.r, 2)}</b> chance, whatever else is true of it. That single split is all any model below can learn.`;

  /* ---------- models vs rule ---------- */
  const order = [best.name, ...E.models.map((m) => m.name).filter((n) => n !== best.name && n !== RULE && n !== RAND), RULE, RAND];
  const SHADE = ["#d6d6dc", "#8e8e97", "#5e5e66"];
  const colorOf = (n) => (n === RULE || n === RAND ? null : SHADE[order.indexOf(n)]);
  document.getElementById("lg-models").innerHTML = order.map((n) => `<span><i class="${n === RULE ? "hit" : n === RAND ? "dash" : ""}"${colorOf(n) ? ` style="background:${colorOf(n)}"` : ""}></i>${n}</span>`).join("");
  P.line(document.getElementById("v-models"), {
    height: 400, left: 44, xMin: Math.log10(50), xMax: Math.log10(100000),
    xTicks: () => [2, 3, 4, 5],
    xFmt: (v) => fmt.compact(Math.round(Math.pow(10, v))),
    yMin: 0, yFmt: (v) => fmt.pct(v, 0), title: "Precision or recall at K for each model",
    series: () => {
      const k = store.get().metric;
      return order.map((n) => ({ name: n, hit: n === RULE, dash: n === RAND, color: colorOf(n), data: M[n].atK.map((a) => ({ x: Math.log10(a.k), y: a[k] })) }));
    },
  });

  /* ---------- daily ---------- */
  const days = D.daily.filter((d) => d.n > 1000);
  const t = (d) => new Date(d + "T00:00:00Z").getTime();
  const cutX = t(E.cut);
  P.line(document.getElementById("v-daily"), {
    height: 200, left: 44, yMin: 0, yMax: 0.06, yFmt: (v) => fmt.pct(v, 0),
    xFmt: (v) => new Date(v).toLocaleDateString("en", { month: "short", year: "2-digit", timeZone: "UTC" }),
    xTicks: (W) => days.filter((d) => d.d.endsWith("-01")).map((d) => t(d.d)).filter((_, i, a) => a.length * 70 < W || i % 3 === 0),
    title: "Daily fraud rate", span: [cutX, t(days.at(-1).d)], spanLabel: "held-out test period", spanNeutral: true,
    series: () => [{ name: "Daily fraud rate", data: days.map((d) => ({ x: t(d.d), y: d.r })), fmt: (v) => fmt.pct(v, 2) }],
  });
  const rs = days.map((d) => d.r);
  document.getElementById("daily-q").textContent = `Share of each day's transactions labelled fraud, ${days.length} days. The shaded stretch is the held-out test period.`;
  document.getElementById("r-daily").innerHTML = `Every day sits between <b>${fmt.pct(Math.min(...rs), 1)}</b> and <b>${fmt.pct(Math.max(...rs), 1)}</b>, with no trend, weekday cycle or drift for a model to exploit, so training on the first ten months and testing on the last three is a fair test.`;

  /* ---------- scorer (mirrors src/fraudlens/risk/engine.py + rules.py) ---------- */
  const RULES = [
    ["new_device", "Transaction from a new device", 20],
    ["amount_anomaly", "Amount far from sender's average (|z| > 2)", 25],
    ["high_amount_ratio", "Amount over 3× sender's average", 15],
    ["velocity_anomaly", "More than 10 transactions in the last hour", 20],
    ["high_risk_merchant", "Merchant's prior fraud rate above 10%", 15],
    ["high_risk_location", "Location's prior fraud rate above 10%", 15],
    ["first_transaction", "First transaction from this sender", 10],
    ["high_frequency_sender", "Sender averages over 20 transactions a day", 10],
  ];
  const F = { first: 0, amount: 185000, hr: 15, rules: new Set(["new_device", "amount_anomaly"]) };
  const Lg = D.logistic;
  const prob = () => {
    const v = { ...Lg.medians, amount_ngn: F.amount, hr: F.hr, first_tx: F.first, tsl: F.first ? 0 : Lg.medians.tsl };
    const z = Lg.features.reduce((a, k, i) => a + Lg.w[i] * ((v[k] - Lg.mean[i]) / Lg.scale[i]), Lg.b);
    return 1 / (1 + Math.exp(-z));
  };
  const form = document.getElementById("score-form");
  const firstSel = h("select", { class: "select", id: "f-first", onchange: (e) => { F.first = +e.target.value; renderScore(); } },
    h("option", { value: 0, selected: true }, "No, a returning sender"), h("option", { value: 1 }, "Yes, first transaction"));
  form.append(h("div", { class: "field wide" }, h("label", { for: "f-first" }, "Sender's first transaction?"), firstSel));
  const amtOut = h("span", { class: "num" });
  form.append(h("div", { class: "field" }, h("div", { class: "rangeval" }, h("label", { for: "f-amt" }, "Amount"), amtOut),
    h("input", { type: "range", id: "f-amt", min: 3, max: 7, step: 0.05, value: Math.log10(F.amount), oninput: (e) => { F.amount = Math.round(Math.pow(10, +e.target.value)); renderScore(); } })));
  const hrOut = h("span", { class: "num" });
  form.append(h("div", { class: "field" }, h("div", { class: "rangeval" }, h("label", { for: "f-hr" }, "Hour"), hrOut),
    h("input", { type: "range", id: "f-hr", min: 0, max: 23, step: 1, value: F.hr, oninput: (e) => { F.hr = +e.target.value; renderScore(); } })));
  document.getElementById("score-rules").append(...RULES.map(([k, label, pts]) =>
    h("label", {}, h("input", { type: "checkbox", checked: F.rules.has(k), onchange: (e) => { e.target.checked ? F.rules.add(k) : F.rules.delete(k); renderScore(); } }), h("span", {}, label), h("span", { class: "num" }, "+" + pts))));

  const LEVELS = [[80, "Critical", "urgent review"], [60, "High", "review"], [30, "Medium", "monitor"], [0, "Low", "allow"]];
  function renderScore() {
    amtOut.textContent = "₦" + fmt.compact(F.amount);
    hrOut.textContent = String(F.hr).padStart(2, "0") + ":00";
    const p = prob();
    const rulePts = Math.min(100, RULES.filter(([k]) => F.rules.has(k)).reduce((a, r) => a + r[2], 0));
    const ml = 0.7 * p * 100, rl = 0.3 * rulePts;
    const score = Math.min(100, Math.max(0, ml + rl));
    const [, level, action] = LEVELS.find(([t]) => score >= t);
    const big = document.getElementById("sc-p");
    big.textContent = score.toFixed(1);
    
    document.getElementById("sc-level").textContent = `${level} risk · ${action}`;
    const bar = document.getElementById("sc-bar");
    bar.style.transform = `scaleX(${(score) / 100})`;
    
    document.getElementById("sc-why").replaceChildren(
      h("li", {}, h("span", {}, `Model: ${fmt.pct(p, 1)} fraud probability × 0.7`), h("span", { class: "num" }, "+" + ml.toFixed(1))),
      h("li", {}, h("span", {}, `Rules: ${rulePts} points × 0.3`), h("span", { class: "num" }, "+" + rl.toFixed(1))));
    document.getElementById("sc-sub").textContent = rl > ml
      ? "The rules decide this score. The model's probability barely moves between transactions here, so on this data it can add at most a few points."
      : "The model contributes more than the rules here.";
  }
  renderScore();

  /* ---------- methods ---------- */
  document.getElementById("m-types").innerHTML = `<table class="tbl"><thead><tr><th>Label</th><th class="r">Transactions</th></tr></thead><tbody>
    <tr><td>Not fraud</td><td class="num r">${fmt.int(D.n - D.fraud)}</td></tr>${D.fraudTypes.map((t) => `<tr><td>${t.k}</td><td class="num r">${fmt.int(t.n)}</td></tr>`).join("")}</tbody></table>`;
  document.getElementById("m-eval-p").textContent = `A ${fmt.compact(E.sample)}-row random sample is sorted by time. Transactions before ${E.cut} train the models (${fmt.int(E.train)} rows); the rest test them (${fmt.int(E.test)} rows, ${fmt.pct(E.testRate, 2)} fraud). LightGBM sees every field; the random forest and logistic regression see the numeric ones (amount, time since last transaction, the dataset's three anomaly scores, hour, first-transaction flag).`;
  document.getElementById("m-eval-t").innerHTML = `<table class="tbl"><thead><tr><th>Ranking</th><th class="r">PR-AUC</th><th class="r">ROC-AUC</th><th class="r">Precision @1,000</th></tr></thead><tbody>${E.models.map((m) =>
    `<tr${m.name === RULE ? ' class="hit"' : ""}><td>${m.name}</td><td class="num r">${m.prAuc.toFixed(4)}</td><td class="num r">${m.rocAuc.toFixed(3)}</td><td class="num r">${fmt.pct(m.atK.find((a) => a.k === 1000).precision, 1)}</td></tr>`).join("")}</tbody></table>`;
  const lp = E.lrProb;
  document.getElementById("m-engine-p").textContent = `On the test set, the logistic model's probability ranges from ${fmt.pct(lp.p01, 1)} to ${fmt.pct(lp.p99, 1)} (1st to 99th percentile), so the model term adds between ${(70 * lp.p01).toFixed(1)} and ${(70 * lp.p99).toFixed(1)} points. Rules supply the rest.`;

  /* ---------- render ---------- */
  function render(st) {
    setDim(st.dim); setMetric(st.metric);
    const d = D.dims[st.dim];
    const rr = d.rows.map((r) => r.r);
    const spread = Math.max(...rr) - Math.min(...rr);
    document.getElementById("dim-q").textContent = `Fraud rate for each ${d.label.toLowerCase()} value, all 5 million rows${d.rows.length > 14 ? `: the seven highest and seven lowest of ${d.rows.length}` : ""}. The dashed line is the overall ${fmt.pct(D.rate, 2)}.`;
    document.getElementById("r-dim").innerHTML = st.dim === "first_tx"
      ? `This is the only field where the rate moves: <b>0%</b> for first transactions, ${fmt.pct(ret.r, 2)} for everyone else.`
      : `Highest to lowest ${d.label.toLowerCase()} differ by just <b>${(spread * 100).toFixed(2)} percentage points</b>. On real data this panel would show hot spots; here every bar sits on the line. Try <b>Sender history</b>.`;
    const k = st.metric;
    const r1k = (n) => M[n].atK.find((a) => a.k === 1000)[k];
    document.getElementById("models-q").textContent = k === "precision"
      ? "Of the top K transactions each model ranks riskiest, the share that are fraud. K on a log scale; test set of " + fmt.compact(E.test) + "."
      : "Of all fraud in the test set, the share each model catches within its top K. K on a log scale.";
    document.getElementById("r-models").innerHTML = k === "precision"
      ? `Review the top 1,000 and ${best.name} finds ${fmt.pct(r1k(best.name), 1)} fraud; the rule finds <b>${fmt.pct(r1k(RULE), 1)}</b>; random order ${fmt.pct(r1k(RAND), 1)}. The lines braid together because there is nothing past the rule to rank.`
      : `Recall climbs with K at the same pace for every model and the rule. None front-loads fraud into the top of the queue.`;
    window.dispatchEvent(new Event("panel:redraw"));
  }
  store.sub(render);
  render(store.get());
})();
