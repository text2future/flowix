import { describe, expect, it } from 'vitest';

import {
  getTodoDocumentTitle,
  setTodoDocumentTitle,
  todoIdFromPath,
  todoTitleFromDocument,
} from './todo-document';

const TASK_PATH = '/notes/.flowx/todos/abcdefghijkl.md';

describe('todoIdFromPath', () => {
  it('reads the stable id from task document paths', () => {
    expect(todoIdFromPath(TASK_PATH)).toBe('abcdefghijkl');
    expect(todoIdFromPath('C:\\notes\\.flowx\\todos\\abcdefghijkl.md')).toBe('abcdefghijkl');
    expect(todoIdFromPath('/notes/任务.md')).toBeNull();
  });
});

describe('todoTitleFromDocument', () => {
  it('reads the task title from the 任务名称 frontmatter property', () => {
    const content = '---\n任务ID: abcdefghijkl\n任务名称: 写周报\nflowix_property_types:\n  任务名称: Text\n---\n';
    expect(todoTitleFromDocument(content)).toBe('写周报');
  });

  it('handles quoted YAML titles and keeps the body out of the title lookup', () => {
    expect(todoTitleFromDocument('---\n任务名称: "周报: 第一期"\n---\n正文首行')).toBe('周报: 第一期');
    expect(todoTitleFromDocument("---\n任务名称: 'Bob''s task'\n---\n- [ ] 子任务")).toBe("Bob's task");
  });

  it('falls back to the leading heading of legacy documents', () => {
    const content = '---\n任务ID: abcdefghijkl\n已完成: false\n---\n# 写周报\n\n备注正文';
    expect(todoTitleFromDocument(content)).toBe('写周报');
  });

  it('supports legacy task list prefixes and returns null without a title', () => {
    expect(todoTitleFromDocument('- [ ] 买牛奶')).toBe('买牛奶');
    expect(todoTitleFromDocument('- [x] 已完成事项')).toBe('已完成事项');
    expect(todoTitleFromDocument('---\n任务ID: abcdefghijkl\n---\n\n正文没有标题')).toBeNull();
    expect(todoTitleFromDocument('---\n任务名称:   \n---\n')).toBeNull();
    expect(todoTitleFromDocument('#   ')).toBeNull();
    expect(todoTitleFromDocument(null)).toBeNull();
  });
});

describe('todo document display titles', () => {
  it('registers the task name for a task document path', () => {
    setTodoDocumentTitle(TASK_PATH, '写周报');
    expect(getTodoDocumentTitle(TASK_PATH)).toBe('写周报');
    // Paths that are not task documents never resolve to a task title.
    setTodoDocumentTitle('/notes/写周报.md', '写周报');
    expect(getTodoDocumentTitle('/notes/写周报.md')).toBeNull();
    setTodoDocumentTitle(TASK_PATH, null);
    expect(getTodoDocumentTitle(TASK_PATH)).toBeNull();
  });
});
