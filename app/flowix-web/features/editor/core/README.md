# Editor engine sources

`core/` and `extensions/markdown/` are derived from the MIT-licensed Tiptap
3.35.0 npm packages. Their original license notices are kept in each directory.
They are the runtime implementation for the whole application, including
Tiptap extensions. Keep the core, Markdown, and extension packages compatible
when updating them.

The root npm dependencies use local `file:` links for `@tiptap/core` and
`@tiptap/markdown`; their versions satisfy peer dependencies of the local Tiptap
extensions. Vite, Vitest, TypeScript, and the Markdown benchmark map
these compatibility names to the local sources. The JSX runtime
subpaths also resolve to the local core. Do not import a second core or
ProseMirror instance. Check `tiptap-resolution.test.ts`, editor integration
tests, the Markdown benchmark, production build and browser smoke tests after
changing resolution or upgrading.

`../pm/` supplies the local `@tiptap/pm` compatibility entry points; they
re-export ProseMirror packages, which remain npm dependencies. StarterKit and
its Tiptap extensions live in `../extensions/tiptap/` and use local `file:`
links. These TypeScript sources require the
project's bundler; the local packages do not provide prebuilt JavaScript for
arbitrary Node use.

The imported baseline has separate lint and frontend-debt limits, rather than
increasing the limits for Flowix-owned code. Local compatibility changes include
TypeScript annotations and unused parameter names; record further changes here.

## Recorded local changes

- `extensions/markdown/MarkdownManager.ts#escapeMarkdownSyntax` no longer
  escapes a double-underscore run. Flowix parses `__text__` as literal text
  (`lib/markdown-literal-underscore`), so escaping it only rewrote real
  identifiers such as `__pycache__` as `\_\_pycache\_\_` on save. Single
  underscores are still escaped because `emStrong` still parses `_text_`.
- `extensions/tiptap/extensions/.../placeholder/utils/buildPlaceholderDecorations.ts`
  falls back to the textblock before a leaf node when a `NodeSelection` sits on
  that leaf. Without it, the empty paragraph next to a selected image or video
  lost its empty-node class and collapsed; the placeholder callback already
  blanks the text for that case.
