# Component implementation

Use existing shadcn/ui components and variants; prefer composition over repeated markup. Integrate Tailwind v4 semantic CSS tokens with @theme inline. Do not blindly reinstall shadcn, change its underlying primitive library, or introduce dependencies if the project already has equivalents. For icons use the existing consistent stroke icon library (Lucide preferred), 16–18px.

| Primitive | Contract |
|---|---|
| Button | 4px radius, 36px height, primary monochrome; secondary border; ghost for quiet actions; destructive semantic only. Icon-only has accessible label. Loading disables repeated action and retains width. |
| Input / Select | 36–40px, 1px border, real label, helper/error association, focus-visible outline. |
| Card / Panel | Surface and border, 0–4px radius, no shadow. Use only for genuine grouping. |
| Badge | Compact 11–12px text, semantic tinted background, label plus optional icon. Avoid large pills. |
| Table | Header 12–13px, body 13–14px, row separators, hover and selected distinct, sorting indicator, empty/loading states, pagination where needed. |
| Tabs | Underline or neutral selection, keyboard support, horizontally scrollable on narrow screens. |
| Dialog / Sheet | Flat surface, border, overlay, focus trap, Escape, focus restoration, explicit cancel. Confirm destructive actions. |
| Tooltip | Brief labels, especially collapsed nav; not sole access to essential information. |
| Toast | Short status feedback; use inline errors for persistent problems; no fake success. |
| Skeleton | Match final layout, neutral, reduced motion friendly. |
| Code | Mono, readable syntax colors in both themes, line numbers, horizontal overflow, copy with feedback. |
| Chart | Neutral series, axes/units/period, actual data, accessible summary; no decorative chart gradients. |

## Suggested composition
AppShell, WorkspaceSwitcher, SidebarNav, PageHeader, SectionHeader, MetricStrip, DataTable, StatusBadge, FilterToolbar, EmptyState, ErrorState, ConfirmDialog, SettingSection, SettingRow, DiffViewer, FileTree, FindingPanel, SourceReference, ChatComposer. Names are suggestions; reuse equivalent existing components. Keep variants typed, use cn() helper if already available, avoid page-specific copies. Prefer semantic classes bg-background, bg-card, text-foreground, text-muted-foreground, border-border, bg-primary, text-primary-foreground. Never use hardcoded white or black for generic surfaces.

## State rules
Default, hover, focus-visible, active, disabled, loading and error must be consistent. Selection uses neutral fill or border; semantic statuses remain separate. Use actual button/link semantics, native controls or accessible primitives. Maintain focus when filtering and navigating; announce asynchronous results. Use 2px focus outline with offset; border contrast for essential controls must be distinguishable from surface.
