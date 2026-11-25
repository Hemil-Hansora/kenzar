---
name: kenzar-design
description: Design and implement consistent Kenzar product UI, including marketing, dashboard, pull requests, AI reviews, repository management, repository chat, settings, and new screens. Use for frontend creation, UI refactoring, component styling, and visual review.
---
# Kenzar design skill

Kenzar is an AI code review platform. Build a restrained, technical developer workspace with an editorial marketing identity inspired by warm paper and functional markup. The product name is Kenzar. Do not invent a new visual identity per page.

## Required workflow
1. Inspect existing routes, shared components, app shell, global CSS and theme provider. Reuse them; do not overwrite unrelated styles or change backend contracts.
2. Read `references/foundations.md` and `references/layouts.md`. Read `references/components.md` for implementation and `references/screens.md` for the target screen. Consult `references/quality.md` before completion.
3. Classify the screen as marketing, standard data page, immersive workspace, or centered management page. Use the corresponding layout, not an ad hoc wrapper.
4. Use customized shadcn/ui primitives, Tailwind CSS v4, Geist and Geist Mono. Apply semantic tokens from `assets/theme.css`; integrate with existing theme rather than duplicating it. Use `assets/tokens.json` as the machine-readable reference.
5. Build real interactions and all relevant states using existing product data. Do not add fake metrics, fabricated AI results, or inert buttons in production. Keep authorization and destructive actions consistent with existing application behavior.
6. Verify light/dark, keyboard navigation, focus, responsive widths, overflow, loading/empty/error states and consistency with neighboring pages. Report unverified checks.

## Non-negotiable rules
- Warm neutral canvas and flat surfaces; no gradients, glass, glow, decorative shadows, floating ornaments, or generic AI sparkle branding.
- Sharp 0–4px corners, 1px borders, balanced density, monochrome primary actions; use color only to communicate meaning.
- Persistent collapsible warm sidebar and shared page headers. Full-width review workspace; centered settings and repository management.
- Settings use the available main content width, centered within the area **excluding the sidebar**, with a responsive maximum width of 1120px. Never center relative to the entire viewport or constrain the content to an arbitrary narrow column. Group related controls; use two columns only when useful.
- No arbitrary hex utilities in components, redundant nested cards, decorative analytics, giant dashboard titles, or marketing copy inside operational screens.
- Severity is always communicated by text/icon as well as color. Use accessible contrast, visible focus, meaningful labels and real navigation.

## Reference priority
This skill and its references govern design. The included V5 HTML is an illustrative visual baseline, not production architecture. Existing product behavior and explicit user instructions take precedence. Do not copy prototype mock data or its legacy CSS into production. If a new page is needed, compose existing primitives and layout rules; extend semantic tokens only for a documented need.
