# Foundations

## Identity
Editorial restraint on the public site; precise, calm developer tools in the authenticated product. Warm parchment, ink-like typography and annotation colors originate in the approved Ditto-inspired exploration. Use Kenzar capitalization in prose and branding. Do not imitate Ditto's oversized pill controls or proprietary fonts.

## Color
Use the semantic roles in theme.css. Light canvas #f7f5f3, surface #ffffff, foreground #171714, muted foreground #6a6559, border #dcd8cf, selected #e7e3dc. Dark canvas #191917, surface #22221f, foreground #eeece7, muted foreground #aaa69a, border #393832, selected #33332d. Primary action is ink in light mode and inverse ink in dark mode. No permanent chromatic brand accent.

Annotation roles: high/critical orange, medium yellow, low/suggestion purple, info blue, passed/resolved green; use separate addition/deletion backgrounds with +/- markers. Critical and high may share a hue but must retain distinct labels. Use accessible foregrounds rather than raw marker colors as text. Do not use severity colors to indicate unrelated navigation or categories.

## Typography
Geist sans for all UI and marketing; Geist Mono for code, commit IDs, line numbers, technical snippets. Load via existing local font setup or Next.js font integration. Fallback to system sans/monospace. Use tabular numerals for metrics and durations.

| Role | Size / line height | Weight |
|---|---|---|
| Marketing display | 64–80 / 1.03 (44 mobile) | 600–700 |
| Marketing section | 40–48 / 1.12 | 600 |
| App page heading | 30 / 36 | 600 |
| Section title | 18–20 / 26 | 600 |
| Body | 14 / 21 | 400 |
| Controls/nav | 14 / 20 | 500 |
| Table | 13–14 / 20 | 400–500 |
| Metadata | 12 / 18 | 400 |
| Code | 12–13 / 20 | 400 |

Display tracking -0.04em to -0.055em; app headings -0.025em; body normal. Never use condensed display fonts for operational labels.

## Geometry and rhythm
4px base grid; 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80 spacing. Controls 36px standard, 40px prominent; compact 32px where necessary. Rows 44–56px. Panels 0–4px radius; controls 4px; avatars/status dots may be circular. Borders 1px. No decorative elevation. Marketing max width 1160–1200px. Transitions 120–200ms, honor reduced motion.
