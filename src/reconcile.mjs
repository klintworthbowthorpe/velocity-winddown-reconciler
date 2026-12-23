import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TIMELINE = JSON.parse(
  fs.readFileSync(path.join(__dirname, "../data/velocity-timeline.json"), "utf8")
);

const APP_OFFLINE = Date.parse(TIMELINE.milestones_utc.velocity_app_offline);
const REFUND_START = Date.parse(TIMELINE.milestones_utc.auto_refund_window_start);
const REFUND_END = Date.parse(TIMELINE.milestones_utc.auto_refund_window_end);
const EPS = 1e-6;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith("--") && i + 1 < argv.length) {
      out[k.slice(2)] = argv[++i];
    }
  }
  return out;
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  return lines.slice(1).map((line) => {
    const vals = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        vals.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    vals.push(cur.trim());
    const row = {};
    headers.forEach((h, idx) => (row[h] = vals[idx] ?? ""));
    return row;
  });
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeCsv(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function reconcile(ledgerRows, chainTxs) {
  const seenKeys = new Set();
  const dedupedTxs = [];
  const records = [];
  const counts = {};
  const addCount = (status) => {
    counts[status] = (counts[status] || 0) + 1;
  };

  for (const tx of chainTxs) {
    const key = `${tx.chain}:${tx.tx_hash}:${tx.instruction_index}`;
    if (seenKeys.has(key)) {
      addCount("DUPLICATE_TX_LOG");
      records.push({
        status: "DUPLICATE_TX_LOG",
        wallet: tx.wallet,
        subaccount: tx.subaccount || "",
        asset: tx.asset,
        expected_amount: null,
        observed_amount: Number(tx.amount),
        delta: null,
        tx_hash: tx.tx_hash,
        instruction_index: tx.instruction_index,
        timestamp_utc: tx.timestamp_utc,
        reason: `Duplicate event key ${key} skipped to prevent double-counting.`
      });
      continue;
    }
    seenKeys.add(key);

    if (tx.signer_requested === true) {
      addCount("SCAM_SIGNATURE_ALERT");
      records.push({
        status: "SCAM_SIGNATURE_ALERT",
        wallet: tx.wallet,
        subaccount: tx.subaccount || "",
        asset: tx.asset,
        expected_amount: null,
        observed_amount: Number(tx.amount),
        delta: null,
        tx_hash: tx.tx_hash,
        instruction_index: tx.instruction_index,
        timestamp_utc: tx.timestamp_utc,
        reason: "Velocity auto-refunds never require signing or a claim site."
      });
      continue;
    }

    if (tx.label === "dfx_claim") {
      addCount("DFX_CLAIM_SEPARATE_TRACK");
      records.push({
        status: "DFX_CLAIM_SEPARATE_TRACK",
        wallet: tx.wallet,
        subaccount: tx.subaccount || "",
        asset: tx.asset,
        expected_amount: null,
        observed_amount: Number(tx.amount),
        delta: null,
        tx_hash: tx.tx_hash,
        instruction_index: tx.instruction_index,
        timestamp_utc: tx.timestamp_utc,
        reason: "DFX recovery claim (dfx.drift.trade, deadline 2028-01-01) is NOT 1:1 USDT auto-refund."
      });
      continue;
    }

    dedupedTxs.push({ ...tx, _used: false, _ts: Date.parse(tx.timestamp_utc), _amt: Number(tx.amount) });
  }

  for (const row of ledgerRows) {
    const wallet = row.wallet;
    const subaccount = row.subaccount || "main";
    const asset = row.asset;
    const expected = Number(row.expected_amount || 0);
    const cat = row.category || "exchange_balance";

    if (cat === "dfx_claim") {
      addCount("DFX_CLAIM_SEPARATE_TRACK");
      records.push({
        status: "DFX_CLAIM_SEPARATE_TRACK",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: null,
        delta: null,
        tx_hash: "",
        instruction_index: "",
        timestamp_utc: "",
        reason: "Track separately under Drift Foundation DFX recovery pool formula."
      });
      continue;
    }

    if (cat === "sanctum_validator_dsol") {
      addCount("SANCTUM_DSOL_SEPARATE");
      records.push({
        status: "SANCTUM_DSOL_SEPARATE",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: null,
        delta: null,
        tx_hash: "",
        instruction_index: "",
        timestamp_utc: "",
        reason: "Validator-staked dSOL via Sanctum is separate from Velocity exchange assets."
      });
      continue;
    }

    const candidates = dedupedTxs.filter(
      (t) => !t._used && t.wallet === wallet && t.asset === asset && t.direction === "inbound"
    );
    const exactMatch = candidates.find((t) => Math.abs(t._amt - expected) <= EPS);
    const chosen = exactMatch || candidates[0];

    if (!chosen) {
      addCount("SCHEDULED_REFUND_PENDING");
      records.push({
        status: "SCHEDULED_REFUND_PENDING",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: 0,
        delta: round6(-expected),
        tx_hash: "",
        instruction_index: "",
        timestamp_utc: "",
        reason: "No matching inbound transfer observed yet; monitor Jan 1–7, 2027 auto-refund window."
      });
      continue;
    }

    chosen._used = true;
    const delta = round6(chosen._amt - expected);

    if (Math.abs(delta) > EPS) {
      addCount("AMOUNT_MISMATCH");
      records.push({
        status: "AMOUNT_MISMATCH",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: round6(chosen._amt),
        delta,
        tx_hash: chosen.tx_hash,
        instruction_index: chosen.instruction_index,
        timestamp_utc: chosen.timestamp_utc,
        reason: "Inbound transfer delta exceeds tolerance (possible force-close slippage, borrow payoff, or fee)."
      });
    } else if (chosen._ts < APP_OFFLINE) {
      addCount("SELF_WITHDRAWAL");
      records.push({
        status: "SELF_WITHDRAWAL",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: round6(chosen._amt),
        delta: 0,
        tx_hash: chosen.tx_hash,
        instruction_index: chosen.instruction_index,
        timestamp_utc: chosen.timestamp_utc,
        reason: "Exact withdrawal settled before Dec 31, 2026 00:00 UTC app shutdown."
      });
    } else if (chosen._ts >= REFUND_START && chosen._ts <= REFUND_END) {
      addCount("MATCHED_AUTO_REFUND");
      records.push({
        status: "MATCHED_AUTO_REFUND",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: round6(chosen._amt),
        delta: 0,
        tx_hash: chosen.tx_hash,
        instruction_index: chosen.instruction_index,
        timestamp_utc: chosen.timestamp_utc,
        reason: "Exact balance returned automatically within Jan 1–7, 2027 refund window."
      });
    } else {
      addCount("UNMATCHED_ORPHAN");
      records.push({
        status: "UNMATCHED_ORPHAN",
        wallet,
        subaccount,
        asset,
        expected_amount: round6(expected),
        observed_amount: round6(chosen._amt),
        delta: 0,
        tx_hash: chosen.tx_hash,
        instruction_index: chosen.instruction_index,
        timestamp_utc: chosen.timestamp_utc,
        reason: "Exact amount matched outside shutdown/refund windows; manual verification required."
      });
    }
  }

  for (const tx of dedupedTxs.filter((t) => !t._used)) {
    addCount("UNMATCHED_ORPHAN");
    records.push({
      status: "UNMATCHED_ORPHAN",
      wallet: tx.wallet,
      subaccount: tx.subaccount || "",
      asset: tx.asset,
      expected_amount: null,
      observed_amount: round6(tx._amt),
      delta: null,
      tx_hash: tx.tx_hash,
      instruction_index: tx.instruction_index,
      timestamp_utc: tx.timestamp_utc,
      reason: "On-chain transfer has no corresponding ledger row."
    });
  }

  const orderedCounts = Object.fromEntries(
    Object.keys(counts).sort().map((k) => [k, counts[k]])
  );

  return {
    schema: "velocity-winddown-reconciliation/v1",
    protocol: TIMELINE.protocol,
    milestones_utc: TIMELINE.milestones_utc,
    summary: {
      ledger_rows: ledgerRows.length,
      chain_events: chainTxs.length,
      total_records: records.length,
      manual_review_items:
        (orderedCounts.AMOUNT_MISMATCH || 0) +
        (orderedCounts.UNMATCHED_ORPHAN || 0) +
        (orderedCounts.SCAM_SIGNATURE_ALERT || 0) +
        (orderedCounts.SCHEDULED_REFUND_PENDING || 0),
      by_status: orderedCounts
    },
    records
  };
}

function toCsv(records) {
  const cols = [
    "status",
    "wallet",
    "subaccount",
    "asset",
    "expected_amount",
    "observed_amount",
    "delta",
    "tx_hash",
    "instruction_index",
    "timestamp_utc",
    "reason"
  ];
  const lines = [cols.join(",")];
  for (const r of records) {
    lines.push(cols.map((c) => escapeCsv(r[c])).join(","));
  }
  return lines.join("\n") + "\n";
}

function toHtml(report) {
  const rows = report.records
    .map(
      (r) => `<tr>
<td><strong>${escapeHtml(r.status)}</strong></td>
<td>${escapeHtml(r.wallet)}</td>
<td>${escapeHtml(r.subaccount)}</td>
<td>${escapeHtml(r.asset)}</td>
<td>${escapeHtml(r.expected_amount ?? "")}</td>
<td>${escapeHtml(r.observed_amount ?? "")}</td>
<td>${escapeHtml(r.delta ?? "")}</td>
<td><code>${escapeHtml(r.tx_hash)}</code></td>
<td>${escapeHtml(r.reason)}</td>
</tr>`
    )
    .join("\n");
  const kpis = Object.entries(report.summary.by_status)
    .map(([k, v]) => `<div class="kpi"><span>${escapeHtml(k)}</span><b>${v}</b></div>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Velocity Wind-Down Reconciliation Proof</title>
<style>body{font-family:system-ui,sans-serif;max-width:1180px;margin:24px auto;padding:0 16px;color:#111}
.kpis{display:flex;flex-wrap:wrap;gap:10px;margin:16px 0}.kpi{border:1px solid #ddd;border-radius:8px;padding:8px 12px}
.kpi span{display:block;font-size:11px;color:#555}.kpi b{font-size:18px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #e2e2e2;padding:6px;text-align:left;vertical-align:top}
th{background:#f6f7f9}code{font-size:11px;word-break:break-all}</style></head>
<body><h1>Velocity Wind-Down Reconciliation Proof</h1>
<p>App offline: <strong>${escapeHtml(report.milestones_utc.velocity_app_offline)}</strong> |
Auto-refund window: <strong>${escapeHtml(report.milestones_utc.auto_refund_window_start)} – ${escapeHtml(report.milestones_utc.auto_refund_window_end)}</strong> |
Read-only · Zero signatures required for refunds</p>
<div class="kpis">${kpis}</div>
<table><thead><tr><th>Status</th><th>Wallet</th><th>Subaccount</th><th>Asset</th><th>Expected</th><th>Observed</th><th>Delta</th><th>Tx Hash</th><th>Reason</th></tr></thead>
<tbody>${rows}</tbody></table></body></html>\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ledger || !args.chain) {
    console.error("Usage: node src/reconcile.mjs --ledger <file.csv> --chain <file.json> [--out-csv <path>] [--out-html <path>]");
    process.exit(2);
  }
  const ledgerRows = parseCsv(fs.readFileSync(args.ledger, "utf8"));
  const chainTxs = JSON.parse(fs.readFileSync(args.chain, "utf8"));
  const report = reconcile(ledgerRows, chainTxs);
  if (args["out-csv"]) fs.writeFileSync(args["out-csv"], toCsv(report.records), "utf8");
  if (args["out-html"]) fs.writeFileSync(args["out-html"], toHtml(report), "utf8");
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
}
