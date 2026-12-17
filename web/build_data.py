"""Build the JSON behind the live FraudLens dashboard.

Input: the synthetic Nigerian transactions dataset (V1, 5,000,000 rows) as CSV
or Parquet; see data/README.md for where to download it.

What it computes, all on the full file unless noted:
  * fraud rate by every categorical field, hour of day and day
  * the first-transaction split (the one deterministic pattern in the labels)
  * a temporal evaluation on a 1.5M-row reservoir sample (first 80% of time
    trains, last 20% tests): LightGBM, Random Forest, Logistic Regression and
    a one-line rule, scored by PR-AUC, ROC-AUC and precision/recall at K
  * the logistic model's weights, so the browser can score a transaction

Run from the repo root:  python web/build_data.py path/to/transactions.csv
Requires: duckdb, pandas, scikit-learn, lightgbm
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data" / "fraud.json"
SEED = 42
SAMPLE = 1_500_000
KS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]
CATS = {
    "merchant_category": "Merchant",
    "location": "City",
    "payment_channel": "Channel",
    "transaction_type": "Type",
    "device_used": "Device",
    "sender_persona": "Sender persona",
}
NUM = ["amount_ngn", "tsl", "sds", "vel", "geo", "hr", "first_tx"]


def main(src: str) -> None:
    con = duckdb.connect()
    reader = f"read_parquet('{src}')" if src.endswith(".parquet") else f"read_csv('{src}', header=true, sample_size=-1)"
    con.sql(f"create view tx as select * from {reader}")
    q = lambda s: con.sql(s).df()

    head = q("select count(*) n, sum(is_fraud::int) f, min(timestamp) t0, max(timestamp) t1 from tx").iloc[0]
    out: dict = {"n": int(head.n), "fraud": int(head.f), "rate": head.f / head.n,
                 "from": str(head.t0)[:10], "to": str(head.t1)[:10]}

    dims = {}
    for col, label in CATS.items():
        d = q(f"select {col} k, count(*) n, avg(is_fraud::int) r from tx group by 1 order by r desc")
        dims[col] = {"label": label, "rows": [{"k": k, "n": int(n), "r": r} for k, n, r in d.itertuples(index=False)]}
    d = q("select hour(timestamp) k, count(*) n, avg(is_fraud::int) r from tx group by 1 order by 1")
    dims["hour"] = {"label": "Hour", "rows": [{"k": f"{k:02d}:00", "n": int(n), "r": r} for k, n, r in d.itertuples(index=False)]}
    d = q("""select case when time_since_last_transaction is null then 'First transaction from sender'
                 else 'Returning sender' end k, count(*) n, avg(is_fraud::int) r,
                 avg(new_device_transaction::int) nd from tx group by 1 order by r""")
    out["firstTx"] = [{"k": k, "n": int(n), "r": r, "newDevice": nd} for k, n, r, nd in d.itertuples(index=False)]
    dims["first_tx"] = {"label": "Sender history", "rows": [{"k": x["k"], "n": x["n"], "r": x["r"]} for x in out["firstTx"]]}
    out["dims"] = dims
    d = q("select fraud_type k, count(*) n from tx where is_fraud group by 1 order by 2 desc")
    out["fraudTypes"] = [{"k": k, "n": int(n)} for k, n in d.itertuples(index=False)]
    d = q("select date_trunc('day', timestamp)::date d, count(*) n, avg(is_fraud::int) r from tx group by 1 order by 1")
    out["daily"] = [{"d": str(dd)[:10], "n": int(n), "r": r} for dd, n, r in d.itertuples(index=False)]

    # ---- temporal model evaluation -------------------------------------
    df = q(f"""select timestamp, is_fraud::int y, amount_ngn, time_since_last_transaction tsl,
        spending_deviation_score sds, velocity_score vel, geo_anomaly_score geo, hour(timestamp) hr,
        transaction_type, merchant_category, location, device_used, payment_channel, sender_persona
        from tx using sample {SAMPLE} rows (reservoir, {SEED})""").sort_values("timestamp")
    df["first_tx"] = df.tsl.isna().astype(int)
    df["tsl"] = df.tsl.fillna(0)
    for c in CATS:
        df[c] = df[c].astype("category")
    cut = df.timestamp.quantile(0.8)
    tr, te = df[df.timestamp < cut], df[df.timestamp >= cut]
    feats = [c for c in df.columns if c not in ("timestamp", "y")]
    mu, sd = tr[NUM].mean(), tr[NUM].std()

    gbm = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=63, random_state=SEED, verbose=-1).fit(tr[feats], tr.y)
    rf = RandomForestClassifier(n_estimators=200, min_samples_leaf=50, n_jobs=-1, random_state=SEED, class_weight="balanced").fit(tr[NUM], tr.y)
    lr = LogisticRegression(max_iter=1000).fit((tr[NUM] - mu) / sd, tr.y)
    rng = np.random.default_rng(SEED)
    preds = {
        "LightGBM": gbm.predict_proba(te[feats])[:, 1],
        "Random forest": rf.predict_proba(te[NUM])[:, 1],
        "Logistic regression": lr.predict_proba((te[NUM] - mu) / sd)[:, 1],
        "Rule: not a first transaction": (1 - te.first_tx.values) + rng.random(len(te)) * 1e-9,
        "Random order": rng.random(len(te)),
    }
    y = te.y.values
    models = []
    for name, p in preds.items():
        ys = y[np.argsort(-p)]
        cum = np.cumsum(ys)
        models.append({
            "name": name, "prAuc": average_precision_score(y, p), "rocAuc": roc_auc_score(y, p),
            "atK": [{"k": k, "precision": cum[k - 1] / k, "recall": cum[k - 1] / y.sum()} for k in KS],
        })
    gain = pd.Series(gbm.booster_.feature_importance("gain"), index=feats)
    names = {"first_tx": "First transaction from sender", "amount_ngn": "Amount", "tsl": "Time since last transaction",
             "sds": "Spending deviation score", "geo": "Geo anomaly score", "vel": "Velocity score", "hr": "Hour of day",
             "merchant_category": "Merchant", "sender_persona": "Sender persona", "location": "City",
             "payment_channel": "Channel", "device_used": "Device", "transaction_type": "Type"}
    p_lr = preds["Logistic regression"]
    out["eval"] = {
        "sample": SAMPLE, "train": len(tr), "test": len(te), "cut": str(cut)[:10], "testRate": float(y.mean()),
        "models": models,
        "gain": [{"k": names[k], "v": v} for k, v in (gain / gain.sum()).sort_values(ascending=False).items()],
        "lrProb": {"p01": float(np.quantile(p_lr, 0.01)), "p50": float(np.median(p_lr)), "p99": float(np.quantile(p_lr, 0.99)), "max": float(p_lr.max())},
    }
    out["logistic"] = {"features": NUM, "mean": mu.tolist(), "scale": sd.tolist(),
                       "w": lr.coef_[0].tolist(), "b": float(lr.intercept_[0]),
                       "medians": {k: float(te[k].median()) for k in NUM}}
    out["generated"] = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":"), default=float))
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / 1024:.0f} KB)")
    for m in models:
        print(f"  {m['name']:32s} PR-AUC {m['prAuc']:.4f}  ROC-AUC {m['rocAuc']:.4f}")


if __name__ == "__main__":
    main(sys.argv[1])
