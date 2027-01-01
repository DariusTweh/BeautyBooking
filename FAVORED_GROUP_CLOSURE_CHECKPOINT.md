# Favored group closure checkpoint

- Branch: `work/group-refund-acceptance`; current commit `8400c941dadba91a4f5436255748ae5cc1bf254b`.
- Hosted app baseline: `dpl_7wtB4G1AD9xDQiNAfZTX9gwiMF6R`; project `beauty-booking-staging`. Previous branch deployment `dpl_FV5KVSmDWGP4svjjpXGNx5Q9koZu` failed at the unchanged base because the build environment lacked the staging Supabase pin. Deployment `dpl_BeFMgigM8vsiMzoEugMTApuwtQNt` for `8400c94` was BUILDING at last check. Current code is not yet verified deployed. Vercel environment-variable listing returned 403 and no local Vercel CLI fallback is installed.
- Hosted DB: `yexvdwjftmwnykexmgda`. Applied migrations: `20270101180000_separate_group_balance_sponsorship`, `20270101181000_pause_notifications_on_provider_quota`.
- G20: separate capped balance sponsor authorization implemented; local group DB regression 25/25. Hosted SQL confirms new table and old outbox rows intact. Hosted Stripe Checkout evidence outstanding; status remains FAILED.
- Resend: hosted email pause is active for 24h. There are 428 undelivered queued/failed email rows without provider IDs, 407 due; they were preserved. Local quota regression 1/1.
- Checks: unit 66/66; full DB suite passed; typecheck passed; targeted lint passed; production build passed.
- Existing verified baseline: G1–G13, G15, G21, G24–G26 and F1–F8. G14, G16, G17, G18, G19, G20 and G22 remain incomplete. G23 invitation and original-payer refund emails reuse prior evidence; eight actual email cases remain blocked by Resend quota (listed in group report).
- Worker: five-minute GitHub cron declarations use OIDC/Trusted Sources; hosted run history has multi-hour gaps. No unattended refund or notification acceptance was established in this continuation.
- Synthetic fixtures/refunds: none created in this continuation; no pending new refunds.
- Backup: prior restricted 153-table data backup and affected-schema archives are retained. Current restricted schema/function snapshot is in `/Users/dariustweh/.codex/favored-group-acceptance.jULjia/group-closure-restricted-schema-backup.json`.
- Owner decision: G18 replacement fee treatment is still pending. Do not activate commercially.
- Next action: resolve the Vercel staging environment pin/deployment path, deploy the tested code to the existing staging project, then use authenticated hosted sessions for G14/G16/G17/G18/G19/G20/G22 and allowed sandbox acceptance. After Resend quota reset, run the eight listed G23 deliveries and inspect worker cadence before closing the release.
