import { describe, expect, it } from 'vitest';
import {
  resolveDocumentBreadcrumb,
  resolveDocumentBreadcrumbItems,
  resolveFileBrowserBreadcrumbItems,
  resolveFileBrowserBreadcrumbs,
} from './file-browser-breadcrumb';

describe('resolveFileBrowserBreadcrumbs', () => {
  it('uses the root directory name and relative file path', () => {
    expect(resolveFileBrowserBreadcrumbs(
      '/Users/rop/Desktop/vibe/flowix-main',
      '/Users/rop/Desktop/vibe/flowix-main/app/src/index.ts',
    )).toEqual(['flowix-main', 'app', 'src', 'index.ts']);
  });

  it('normalizes Windows separators', () => {
    expect(resolveFileBrowserBreadcrumbs(
      'C:\\work\\flowix-main',
      'C:\\work\\flowix-main\\app\\src\\index.ts',
    )).toEqual(['flowix-main', 'app', 'src', 'index.ts']);
  });

  it('shows only the root before a file is selected', () => {
    expect(resolveFileBrowserBreadcrumbs('/workspace/flowix-main', null))
      .toEqual(['flowix-main']);
  });

  it('keeps the exact folder path for each clickable breadcrumb', () => {
    expect(resolveFileBrowserBreadcrumbItems(
      '/workspace/flowix-main',
      '/workspace/flowix-main/app/src/index.ts',
    )).toEqual([
      { label: 'flowix-main', path: '/workspace/flowix-main', type: 'folder' },
      { label: 'app', path: '/workspace/flowix-main/app', type: 'folder' },
      { label: 'src', path: '/workspace/flowix-main/app/src', type: 'folder' },
      { label: 'index.ts', path: '/workspace/flowix-main/app/src/index.ts', type: 'file' },
    ]);
  });
});

describe('resolveDocumentBreadcrumbItems', () => {
  it('drops the note suffix on the current file only, like the file tree', () => {
    expect(resolveDocumentBreadcrumbItems(
      '/notebooks/小红书运营知识库',
      '/notebooks/小红书运营知识库/08 原则/番茄笔记.md',
    )).toEqual([
      { label: '小红书运营知识库', path: '/notebooks/小红书运营知识库', type: 'folder' },
      { label: '08 原则', path: '/notebooks/小红书运营知识库/08 原则', type: 'folder' },
      { label: '番茄笔记', path: '/notebooks/小红书运营知识库/08 原则/番茄笔记.md', type: 'file' },
    ]);
  });

  it('also hides html and collection suffixes, and keeps unknown extensions', () => {
    const labels = (file: string) => {
      const items = resolveDocumentBreadcrumbItems('/space', `/space/${file}`);
      return items[items.length - 1]!.label;
    };
    expect(labels('report.html')).toBe('report');
    expect(labels('数据.table.yaml')).toBe('数据');
    expect(labels('素材.lib.yaml')).toBe('素材');
    expect(labels('工作台.workdocs.yaml')).toBe('工作台');
    expect(labels('config.json')).toBe('config.json');
  });

  it('reads a nameless collection index as its folder, not as .index.yaml', () => {
    // 集合名不是文件名：`.index.yaml` 与所在文件夹合并成一段当前集合。
    expect(resolveDocumentBreadcrumbItems(
      '/notebooks/知识库',
      '/notebooks/知识库/08 原则/.index.yaml',
    )).toEqual([
      { label: '知识库', path: '/notebooks/知识库', type: 'folder' },
      { label: '08 原则', path: '/notebooks/知识库/08 原则', type: 'file' },
    ]);
    // 集合就在根目录时只剩一段。
    expect(resolveDocumentBreadcrumbItems('/notebooks/知识库', '/notebooks/知识库/.index.yaml'))
      .toEqual([{ label: '知识库', path: '/notebooks/知识库', type: 'file' }]);
  });

  it('falls back to the real filename when stripping leaves nothing', () => {
    const items = resolveDocumentBreadcrumbItems('/space', '/space/.md');
    expect(items[items.length - 1]!.label).toBe('.md');
  });

  it('never rewrites folder segments that look like files', () => {
    expect(resolveDocumentBreadcrumbItems('/space', '/space/docs.md/readme.md')).toEqual([
      { label: 'space', path: '/space', type: 'folder' },
      { label: 'docs.md', path: '/space/docs.md', type: 'folder' },
      { label: 'readme', path: '/space/docs.md/readme.md', type: 'file' },
    ]);
  });
});

describe('resolveDocumentBreadcrumb', () => {
  const note = '/notebooks/知识库/08 原则/番茄笔记.md';

  it('gives a collection document the same path breadcrumb as a note', () => {
    expect(resolveDocumentBreadcrumb({
      filePath: '/notebooks/知识库/08 原则/.index.yaml',
      scopeRoots: ['/notebooks/知识库'],
    })).toEqual([
      { label: '知识库', path: '/notebooks/知识库', type: 'folder' },
      { label: '08 原则', path: '/notebooks/知识库/08 原则', type: 'file' },
    ]);
    expect(resolveDocumentBreadcrumb({
      filePath: '/notebooks/知识库/数据.table.yaml',
      notebookRoots: ['/notebooks/知识库'],
    })?.map((item) => item.label)).toEqual(['知识库', '数据']);
  });

  it('prefers the first explicit scope root', () => {
    expect(resolveDocumentBreadcrumb({
      filePath: note,
      scopeRoots: [null, '  ', '/notebooks/知识库'],
      notebookRoots: ['/notebooks'],
    })?.map((item) => item.label)).toEqual(['知识库', '08 原则', '番茄笔记']);
  });

  it('derives ownership from the notebook list when the surface carries no scope', () => {
    expect(resolveDocumentBreadcrumb({
      filePath: note,
      scopeRoots: [null],
      notebookRoots: ['/notebooks', '/notebooks/知识库'],
    })?.map((item) => item.label)).toEqual(['知识库', '08 原则', '番茄笔记']);
  });

  it('falls back to the tree root', () => {
    expect(resolveDocumentBreadcrumb({
      filePath: note,
      treeRoot: '/notebooks/知识库/08 原则',
    })?.map((item) => item.label)).toEqual(['08 原则', '番茄笔记']);
    expect(resolveDocumentBreadcrumb({ filePath: null, treeRoot: '/notebooks' })).toBeNull();
  });

  it('describes an unowned file by its full absolute path, detached from the file tree', () => {
    // Finder 直接打开的笔记：没有任何根能解释它，于是给出完整路径；
    // 所有文件夹段标 detached —— 这些目录不在文件树里，不能弹下拉。
    expect(resolveDocumentBreadcrumb({ filePath: '/Users/rop/Desktop/会议记录.md' })).toEqual([
      { label: 'Users', path: '/Users', type: 'folder', detached: true },
      { label: 'rop', path: '/Users/rop', type: 'folder', detached: true },
      { label: 'Desktop', path: '/Users/rop/Desktop', type: 'folder', detached: true },
      { label: '会议记录', path: '/Users/rop/Desktop/会议记录.md', type: 'file' },
    ]);
    // 根目录下的文件只有一段。
    expect(resolveDocumentBreadcrumb({ filePath: '/notes.md' })).toEqual([
      { label: 'notes', path: '/notes.md', type: 'file' },
    ]);
  });

  it('keeps the drive as the first segment when the unowned file lives on Windows', () => {
    expect(resolveDocumentBreadcrumb({ filePath: 'C:\\Users\\rop\\会议记录.md' })).toEqual([
      { label: 'C:', path: 'C:/', type: 'folder', detached: true },
      { label: 'Users', path: 'C:/Users', type: 'folder', detached: true },
      { label: 'rop', path: 'C:/Users/rop', type: 'folder', detached: true },
      { label: '会议记录', path: 'C:/Users/rop/会议记录.md', type: 'file' },
    ]);
  });

  it('never marks a resolved root as detached', () => {
    const trail = resolveDocumentBreadcrumb({ filePath: note, notebookRoots: ['/notebooks'] });
    expect(trail?.every((item) => item.detached === undefined)).toBe(true);
  });
});
