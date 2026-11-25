# Kenzar design skill

Install by copying the entire `kenzar-design` folder into the skill discovery location supported by your coding agent. For agents that support project skills under `.agents/skills/`, use `.agents/skills/kenzar-design/`; for Claude Code use `.claude/skills/kenzar-design/`. Verify your agent's configured discovery path. Keep SKILL.md and relative references together.

Example invocation: “Use the kenzar-design skill to implement repository settings. Reuse existing shadcn components and preserve backend behavior.”

`assets/theme.css` is a Tailwind v4 starter to merge, not a replacement for an existing global stylesheet. Map Geist fonts to the project's loader variables as needed. `examples/kenzar-design-v5.html` is a standalone mock prototype, not a React implementation. Settings/repository management max width changed from 880 to 1120px; this is a proposed refinement of the approved V4 design. Browser and production integration tests have not been run.
