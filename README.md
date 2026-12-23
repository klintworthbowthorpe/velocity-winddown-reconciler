# velocity-winddown-reconciler

Zero-dependency, read-only reconciliation and audit-proof CLI for the **Velocity Exchange (Drift successor) Dec 31, 2026 wind-down** and **Jan 1–7, 2027 automatic refund window**.

> Source timeline verified from the [official Velocity Wind-Down FAQ](https://velocity.exchange/blog/velocity-wind-down-faq) (2026-12-23):
> - **2026-12-16 14:00 UTC**: Reduce-only (no new deposits, positions, or borrows)
> - **2026-12-18 00:00 UTC**: Insurance fund 13-day cooldown deadline
> - **2026-12-31 00:00 UTC**: Velocity app goes offline
> - **2027-01-01 to 2027-01-07**: Remaining positions force-closed and balances auto-returned to owner wallets (**no claim site or signing required**)
> - **DFX recovery claims** (`dfx.drift.trade`, April 1, 2026 snapshot, closes **2028-01-01 00:00 UTC**): redemption depends on recovery pool ÷ tokens outstanding — **not 1:1 USDT**.

## Why teams break on wind-down accounting

1. **Multi-subaccount auto-refunds** collide with pre-shutdown self-withdrawals.
2. **Duplicate RPC/webhook event logs** inflate returned balances unless deduplicated by `(chain, tx_hash, instruction_index)`.
3. **Force-close slippage & borrow payoff deltas** create false mismatches without explicit tolerance queues.
4. **DFX recovery tokens** get mistakenly booked as 1:1 USDT auto-refunds.
5. **Sanctum validator-staked dSOL** is separate from exchange-deposited dSOL.
6. **Phishing "claim refund" prompts** are flagged because Velocity auto-refunds require zero wallet signatures.

## Quickstart (Node >= 22, 0 dependencies)

```bash
npm test
npm run reconcile
node src/reconcile.mjs \
  --ledger fixtures/ledger-synthetic.csv \
  --chain fixtures/chain-synthetic.json \
  --out-csv proof.csv \
  --out-html proof.html
```

All bundled fixtures are **explicitly labeled synthetic demo data**. Production runs ingest only client-authorized ledger exports and public on-chain transfer logs.

## White-Label Channel Licensing

For Solana crypto-tax platforms, portfolio trackers, accounting software, and trading desks handling Velocity exits:

- **Channel White-Label License**: **$10,000 USDC** (multi-client embedding, batch CSV/JSON/HTML proof export, 30-day refund-window maintenance)
- **Single-Desk Pilot**: **$5,000 USDC** (fixed scope, read-only reconciliation + anomaly queue)
- **Settlement**: Direct **Base native USDC** (Circle official contract) after lawful contracting review — no custody, no wallet access, no signing keys.
- **Hub**: https://klintworthbowthorpe.xyz · **Contact**: hello@klintworthbowthorpe.cv
