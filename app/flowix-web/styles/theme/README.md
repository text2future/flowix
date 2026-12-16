# Theme tokens

Each resolved theme owns a complete set of semantic tokens in its CSS file.
Settings display localized names for the runtime theme IDs.

| Settings name | Theme ID | Palette file |
| --- | --- | --- |
| Light / 浅色 | `light` | `light.css` |
| Whale Blue / 鲸蓝 | `whale-blue` | `whale-blue.css` |
| Dark / 深色 | `dark` | `dark.css` |

The app defaults to `light`. The System setting selects `light` or `dark`
according to the operating system appearance. In the CSS cascade, Light defines
the `:root` fallback and the other palettes apply via `data-theme`.
The desktop preference file still encodes these two selections as `rock` and
`light`, respectively, so installed and development builds can share settings.
The desktop IPC and webview always use the IDs in the table.

Components consume semantic roles for colors. Keep token names consistent
across themes and preserve distinct roles even when their values match.

- `--background`, `--card`, `--popover`, `--input-bg`, `--document-bg`,
  `--agent-bg`, `--frame-bg`, and `--list-bg` describe different surfaces.
- `--foreground`, `--muted-foreground`, `--document-foreground` and
  `--primary-foreground` describe text on their respective surfaces.
- `--border` outlines controls and surfaces, `--border-popup` outlines popups,
  and `--divider` marks structural separators such as workspace column edges.
- `--primary` is a control color; `--brand` is the accent and can differ from
  it. Do not assume their foreground colors are interchangeable in new UI.
- `--info`, `--success`, `--warning`, and `--destructive` represent states.
  `--info` is also used for selections and borders. Its white foreground must
  have at least 4.5:1 contrast for normal text.
- `--document-tag-bg` contributes to property-tag hover; the editor's
  `--editor-tag-background` is defined in `editor-tokens.css` and currently
  follows `--muted`.
- `editor-tokens.css` is the editor's semantic color contract. Add editor roles
  there and have editor-owned styles consume them; it covers surfaces, text,
  controls, Markdown/code, selection/tables, annotations/search and elevation.
- Memo colors, document links, and Shiki remain source roles that editor tokens
  map to editor-specific uses. Window material has its own roles; check consumers
  before merging or removing a token.

Keep component rules in their owning stylesheet. Use theme-specific selectors
only for behavior that cannot be expressed with semantic tokens. Changes to
selectors or import order require checking the compiled CSS cascade.

When adding or changing a theme, check the CSS palette, `lib/theme/palette.ts`,
`lib/theme/options.ts` preview, preferences display order, shortcut cycle,
`public/theme-boot.js`, critical first-paint colors in `index.html`, and desktop
theme/window colors. The first-paint allowlist intentionally excludes member-only
themes until entitlement is verified. Shiki uses the shared `github-light`
palette for light themes and `github-dark` for dark themes, independent of the
individual theme. Markdown accents follow each theme's source palette: MarkText
for Everforest and Ayu Mirage, Rose Pine Dawn's official palette, the community
Ulysses-inspired Obsidian palette, and Tokyo Night Light. Run the theme contract
test and check the main window, editor, dialogs, Agent and tables in light and
dark themes.
