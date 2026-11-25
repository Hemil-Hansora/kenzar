# Quality gate

Before shipping, verify:
- Shared shell and primitives reused; no one-off style system or inconsistent brand spelling.
- Light/dark tokens cover backgrounds, text, borders, icons, forms, dialogs, charts, code and semantic statuses. Theme persists and respects system preference if supported. Avoid flash of incorrect theme.
- Text contrast WCAG AA target (4.5:1 normal text, 3:1 large text); essential controls and focus indicators at least 3:1 where applicable. Do not assume every reference color pair passes. Test actual pairs.
- Keyboard navigation, visible focus, accessible names, dialogs, tab selection, status announcements, reduced motion; do not rely on color alone.
- Widths 360, 768, 1024, 1440, 1920px; expanded/collapsed sidebar; long repo names, paths, large diffs and long chat replies. Main area has no accidental horizontal scrolling. Settings centered within main area, fill until 1120px cap. Code/table scrolling stays local.
- Loading, empty, error, partial, permission denied, stale, disabled and success states where applicable; realistic content, no dummy production data or misleading buttons.
- No gradients, glass, glowing accents, excessive rounded cards, gratuitous bento layouts, random icons, oversize headings, decorative charts, fake testimonials, or excessive whitespace.
- Run available lint/typecheck/tests and visual browser checks; report anything not verified. Do not assert a passing check without running it.
