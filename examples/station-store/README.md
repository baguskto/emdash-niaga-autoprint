# Example: station store

An EmDash 1.7 site running the Niaga commerce core with its mock providers and this print station. It is the commerce
core's `examples/basic-store` with `niagaAutoprint()` added, on port 4420. Use it to try the station, to run the
station's end-to-end script against the real admin API, and to take the README screenshots.

This folder is its own pnpm project (not part of the plugin's workspace), so the plugin's CI does not install Astro and
wrangler. It installs the plugin from `../..` as a copy, so build the plugin first and install again after a change.

```bash
# in the repository root
pnpm install && pnpm build
cd examples/station-store
pnpm install
pnpm dev            # writes .dev.vars with fresh mock webhook tokens on first run; http://localhost:4420
```

Sign in at `http://localhost:4420/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin` (dev only), then open
**Niaga > Auto-print** and **Niaga > Print documents**.

```bash
bash scripts/e2e.sh           # the commerce core's own end to end (catalogue, checkout, pay, book, label data)
bash scripts/station-e2e.sh   # the print station: queue from the outbox, claims, close once, reprint, documents
```

Both print PASS or FAIL per step and never print tokens. From the repository root,
`BASE=http://localhost:4420 pnpm docs:shots` takes the screenshots in `docs/screenshots`.

The mock providers keep their invoices and parcels in memory, so after a dev server restart old mock orders can no
longer be paid or have their labels fetched; new orders work as before.
