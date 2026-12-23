import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const cli = path.join(root, "src/reconcile.mjs");
const ledger = path.join(root, "fixtures/ledger-synthetic.csv");
const chain = path.join(root, "fixtures/chain-synthetic.json");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vel-rec-"));
const outCsv = path.join(tmpDir, "proof.csv");
const outHtml = path.join(tmpDir, "proof.html");

const run1 = execFileSync(process.execPath, [cli, "--ledger", ledger, "--chain", chain, "--out-csv", outCsv, "--out-html", outHtml], { encoding: "utf8" });
const run2 = execFileSync(process.execPath, [cli, "--ledger", ledger, "--chain", chain], { encoding: "utf8" });
assert.equal(run1, run2, "Reconciliation output must be deterministic");

const report = JSON.parse(run1);
assert.equal(report.schema, "velocity-winddown-reconciliation/v1");
assert.deepEqual(report.summary.by_status, {
  AMOUNT_MISMATCH: 1,
  DFX_CLAIM_SEPARATE_TRACK: 2,
  DUPLICATE_TX_LOG: 1,
  MATCHED_AUTO_REFUND: 1,
  SANCTUM_DSOL_SEPARATE: 1,
  SCAM_SIGNATURE_ALERT: 1,
  SCHEDULED_REFUND_PENDING: 1,
  SELF_WITHDRAWAL: 1,
  UNMATCHED_ORPHAN: 1
});

assert.ok(fs.readFileSync(outCsv, "utf8").includes("MATCHED_AUTO_REFUND"));
assert.ok(fs.readFileSync(outHtml, "utf8").includes("Velocity Wind-Down Reconciliation Proof"));
fs.rmSync(tmpDir, { recursive: true, force: true });

const forbidden = [
  /@gmail\.com/i,
  /linkedin\.com/i,
  /¥99/,
  /砖块儿/,
  /private\s*key/i,
  /seed\s*phrase/i,
  /mnemonic/i,
  /未成年/,
  /身份证/
];

function walk(dir) {
  let files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files = files.concat(walk(full));
    else files.push(full);
  }
  return files;
}

for (const file of walk(root)) {
  if (path.resolve(file) === path.resolve(fileURLToPath(import.meta.url))) continue;
  const text = fs.readFileSync(file, "utf8");
  for (const pat of forbidden) {
    assert.ok(!pat.test(text), `Hygiene check failed in ${file}: ${pat}`);
  }
}

console.log("PASS determinism (byte-identical repeated run)");
console.log("PASS all 9 reconciliation buckets verified");
console.log("PASS CSV + HTML audit proof generation");
console.log("PASS hygiene scan (0 forbidden hits)");
console.log("All 4 velocity-winddown-reconciler checks passed (0 dependencies).");
