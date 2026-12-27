/**
 * Pure URL helpers for the workspace todo page.
 *
 * The todo page is a normal main-column web surface target whose URL is a
 * `flowix://` identity, the same pattern the skill market uses. The notebook
 * id travels in the query string so each notebook opens its own
 * `.flowx/todos/todos.db` and restored sessions keep that binding.
 */
export function todosPageUrl(notebookId: string): string {
  return `flowix://todos?notebook=${encodeURIComponent(notebookId)}`;
}

export function todosNotebookIdForUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'flowix:' || url.hostname !== 'todos' || url.username || url.password || url.port
      || (url.pathname && url.pathname !== '/') || url.hash) return null;
    const notebookId = url.searchParams.get('notebook')?.trim();
    return notebookId ? notebookId : null;
  } catch {
    return null;
  }
}
