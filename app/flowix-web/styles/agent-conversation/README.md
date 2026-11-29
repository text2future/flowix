# Agent style ownership

`../agent-conversation.css` is the stylesheet entry point for all Agent UI.

- `surface.css` defines product typography and shared content-column tokens on
  `.agent-conversation-surface`. Theme tokens remain shared with the product.
- This folder contains shared conversation message, composer, settings, and
empty-state styles. The embedded editor frame and its editor-host stylesheet have
  been removed.
- Sidebar conversations use `.agent-conversation-detail`. Shared composer and
message rules must work in a standalone conversation surface without an outer `.markdown-editor`.
- Composer geometry tokens (`--agent-composer-send-size`, `--agent-composer-bottom-padding`,
  `--agent-composer-max-height`) live on `.agent-conversation-surface`.
- Every selector in this tree must be namespaced with `agent-`. Sibling
  namespaces (`media-*`, `pi-model-picker*`) belong to their own stylesheet or
  must be prefixed.

Portaled panels (slash menu, note picker, attachment image preview, note
reference preview, model pickers) are appended to `document.body` and therefore
cannot rely on `.agent-conversation-surface` as an ancestor. Rules for them:

- They still belong here, in the Agent stylesheet entry — never in `editor.css`.
  Loading `agent-conversation.css` alone must be enough to render Agent UI.
- They may only consume theme tokens (`--border`, `--input-bg`, `--muted`…), not
  surface-scoped custom properties such as `--agent-content-max-width`.
- They must be explicitly namespaced (`agent-composer__*`, `agent-*`) because
  they sit outside the surface subtree.

Agent UI must not require a `.markdown-editor` ancestor. Standalone conversations
must not add that class to obtain layout or typography.

Document-owned selectors must exclude `.agent-conversation-surface` and all its
children on their **target element**, using this zero-specificity boundary:

```css
.markdown-editor .tiptap p:where(:not(.agent-conversation-surface, .agent-conversation-surface *)) {
  /* Document paragraph styles. */
}
```

An exclusion on the ancestor `.tiptap` does not protect a nested composer: the
outer document's `.tiptap` can still satisfy that selector. Inherited properties
such as font, line height and text alignment are owned by `surface.css` instead.

Run `npm run check:agent-style-boundaries` after changing document/Agent styling.
It checks CSS ownership and uses Chromium to compare the three surfaces while
changing the outer editor's typography, including reference/remove controls and
expanded content widths. Use `--fixture-only` to inspect the fixture in WKWebView
or another browser; this is CSS scoping, not Shadow DOM isolation.

The static half of that check enforces the rules above so they cannot rot:

- every document-owned rule carries the target-element exclusion;
- no Agent stylesheet depends on `.markdown-editor`;
- every selector in this tree is namespaced with `agent-` (a bare `media-*` or
  `pi-model-picker*` selector fails the check — move it out or prefix it);
- the surface root tokens are declared on `.agent-conversation-surface` in
  `surface.css` and nowhere else;
- every `var(--agent-*)` / `var(--agent-composer-*)` consumed here is declared by Agent CSS,
  a theme file, or the explicit JS-provided list in the script.
