# Favored professional design system

The approved Favored workspace, built from the purchased Aveeya UI Kit, is the sole visual authority for new workflows. Carry its Satoshi typography, palette, layout, navigation, cards, forms, buttons, icons and responsive behavior into organizer, participant, stylist, merchant, payment, scheduling and support flows. Use the shared components in [src/components/favored](../../src/components/favored) and preserve approved Favored screens.

Beauty Booking is obsolete as a design reference. Extract usable business logic and render it with approved Favored components. Leave its old visual components, layouts and styling out of new work, including recolored versions.

## Component mapping

| Licensed source | Favored professional workspace |
| --- | --- |
| `src/app/globals.css` and Satoshi Fontshare stylesheet | The same Satoshi files used by the customer implementation. The Overview greeting uses Aveeya’s lighter page heading at 40, 52, and up to 72 px. The date uses its overline hierarchy. |
| `src/components/ui/Section.tsx` | The 20 px mobile and 32 px tablet gutters match the kit. Desktop uses a 30–50 px content gutter inside the new navigation rail. |
| `src/components/ui/Banner.tsx`, `PageHero.tsx` | The copy-and-image banner carries the date, stylist greeting, business, and booking actions. It stacks at 390 px and becomes a split layout at 768 px. |
| `src/components/ui/Button.tsx` | `AveeyaAction` adapts the pill, arrow-in-circle, outline and underlined link variants. `ShareBooking` uses the outline button for clipboard interaction. |
| `src/components/layout/Navbar.tsx` | The desktop rail uses its active-pill treatment. The tablet and mobile menu adapts its bordered hamburger, full-screen overlay, and divided links using a native dialog with keyboard dismissal and focus return. The overlay keeps Aveeya’s fade and vertical motion with reduced-motion support. |
| `src/app/globals.css`, treatment card and page hero surfaces | The overview uses Aveeya’s 12 px surfaces, fine dividers, light metric typography and semantic status dots. Its agenda and financial metrics are workspace extensions. |
| `src/components/booking/BookingWizard.tsx`, `src/components/contact/ContactForm.tsx` | Keep these as the source for grouped fields, step sequencing, labels and validation in the next workflow pass. The share-link fallback uses the existing Favored outline treatment and the kit’s 6 px radius. |
| Lucide icons in the original `Navbar` and `Button` | Lucide supplies the menu, close, arrows and workspace destination icons. Icons accompany visible labels or accessible names. |
| Favored customer `customer-tokens.css`, wordmark and `14-banner-professional.jpg` | Use Favored’s cream, warm white, mauve, plum, and border colors. The approved professional photo uses Aveeya’s neutral photo grade and Favored’s original focal point. |

## Component and route boundaries

- `src/app/layout.tsx` supplies the document and base assets. `src/app/(site)/layout.tsx` owns the public header and footer. The route group preserves all public URLs. `src/app/pro/layout.tsx` authenticates and renders `WorkspaceShell` and its navigation. The existing Next.js proxy still matches `/pro/:path*`.
- `src/app/globals.css` scopes the previous customer and internal styles to `.legacy-ui`. The professional shell and `src/app/(auth)` use `src/components/favored/workspace.css`. The professional tools have a `.fv-workflow` layout and use the same palette, radii, font, buttons and form groups as the overview. Routes use the same loading, error and unavailable patterns.
- Use `PageHeading` at interior entry points and `EmptyState` for empty resources. Keep date navigation and section selectors as links and use button controls for actions. Use grouped service fields, a weekly-hours editor and labeled financial metrics. The design supports touch targets and keyboard navigation.
- Use `AveeyaAction` and `SectionHeading` for actions and labeled sections. Reuse the overview’s visible status labels and links to detail whenever a list represents appointments or money. Keep the database-specific reads in route or server components.
- Use real scoped records in the product. Keep loading, empty, unavailable, and partial responses readable. Synthetic values belong in the local fixture under `tests/visual/`.
- Keep the original UI kit archive, Figma document, sample clinic assets and test screenshots outside deployment uploads. Use the sourced font and approved Favored assets needed by the application.

## Review procedure

Compare new screens with the approved workspace at 1440, 768 and 390 px. Review navigation, hierarchy, typography, spacing, component states and relevant populated and empty views. Confirm that legacy styles do not reach the new workflow.

Run `node tests/visual/favored-overview.mjs` from the repository root. The script starts the project on loopback port 3246 and installs a temporary development-only fixture route for the duration of the run. It captures populated and empty states at 1440, 768 and 390 px, plus the touch menu. Review the images in `.local/favored-workspace-review/`. The [workflow review](professional-workflow-release.md) links to the authenticated captures, loading and error states, and release results.
