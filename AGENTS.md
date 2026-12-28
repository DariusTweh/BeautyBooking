<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Favored frontend design

- The approved Aveeya-based Favored workspace is the sole visual authority for new development across organizer, participant, stylist and account workflows. Use its Satoshi typography, tokens, navigation, surfaces, forms, buttons, responsive layouts, icons and approved assets. The kit source is in `~/Downloads/Aveeya-UI-Kit`.
- Preserve existing authentication, authorization, database contracts, booking rules, payments, and business logic while replacing presentation.
- Build new workflows with the [Favored design system](docs/favored/professional-design-system.md) and approved primitives. Extract reusable logic from Beauty Booking when needed and render it with Favored components. Never use or recolor the obsolete Beauty Booking interface as a reference or foundation. Preserve approved Favored screens.
- Compare changed screens against the approved workspace and review browser screenshots at 1440, 768 and 390 px, including populated and empty states where applicable. Verify typography, spacing, navigation, components and the absence of obsolete styling.

Favored deployments target production unless the requester names another environment. Verify the current live baseline and hosted database compatibility before promoting the tested release.
