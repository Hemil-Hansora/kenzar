# Layout patterns

## Shared shell
Authenticated shell: warm sidebar 210px expanded, 60px collapsed; main area min-width:0 and flex:1. Shared top bar about 60px where present. Sidebar includes workspace switcher, Overview, Pull requests, AI reviews, Repositories, Repository chat, Settings; group navigation consistently, keep account controls at bottom. Collapse preference persists; collapsed icons have accessible labels and tooltips. Active item uses neutral selected surface and medium weight. Sidebar sticky or fixed with independent overflow. Use actual route links, aria-current and correct breadcrumbs. Do not duplicate global navigation inside every page.

## Standard data pages
Full available main area with inner max-width 1440px, centered, padding 24–44px desktop, 16px mobile. Header: breadcrumb, page title, concise description, one primary action when appropriate. Toolbar above tables; section gaps 24–32px. Dashboard metrics flat, four columns desktop, two narrow, one if necessary. Data tables may scroll horizontally inside their own region.

## Immersive workspace
Review: files 160–240px, diff minmax(0,1fr), findings 260–340px. Main workspace no max-width; independently scrollable panes with visible separators. Preserve code horizontal scrolling, line numbers and sticky pane headers. At narrower widths move findings into a tab or drawer, then files; never squash all three panes into unreadable columns. Chat uses conversation rail 220px, flexible main region, messages and composer centered up to 760px. Source details can open a drawer without losing conversation.

## Centered management (updated)
Settings and repository detail use full main area with an inner max width **1120px** and margin-inline:auto. The center is measured in the main area after sidebar width, not the window. The wrapper fills available width until the cap, with consistent 24–44px outer padding. Header, tabs, sections and footer share the same edges. Use a two-column label/control layout inside setting rows, not huge empty gutters or a narrow centered form. Related fields may form a two-column grid on wide screens; long forms and mobile use one column. Keep destructive actions separated by a border and clear confirmation. Avoid fixed heights and vertical centering. Max width is a cap, not a fixed width.

```tsx
<main className="min-w-0 flex-1 px-4 py-8 md:px-8 xl:px-10">
  <div className="mx-auto w-full max-w-[1120px] space-y-6">
    <PageHeader title="Settings" description="Manage your workspace preferences." />
    <SettingsTabs />
    <SettingsContent />
  </div>
</main>
```
PageHeader, SettingsTabs and SettingsContent represent existing or reusable application components, not shadcn exports. Shell must not add a second conflicting max-width. At mobile widths use off-canvas navigation or equivalent accessible compact nav. Test expanded and collapsed sidebar separately.
