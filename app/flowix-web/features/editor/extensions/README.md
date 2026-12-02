# Tiptap extensions

These packages contain the Tiptap 3.35.0 StarterKit, extensions, and the
`@tiptap/extensions` package used by Flowix. Each retains its upstream license
and exposes its original subpaths. Root `file:` dependencies make the whole
Tiptap dependency graph local; `npm run check:package-manager` rejects remote
Tiptap entries in the lockfile. ProseMirror remains an npm dependency.

The original upstream test files are not included. Compatibility edits rename
unused callback arguments to satisfy Flowix TypeScript settings. Keep the
imported-source lint and debt baselines separate from Flowix-owned code, and
validate editor behavior and module identity when changing these packages.
