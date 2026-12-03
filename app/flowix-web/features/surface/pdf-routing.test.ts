import { describe, expect, it } from 'vitest';
import { resolveWorkspaceFileSurfaceKind } from '@features/workspace/public/surface-api';
import { workspaceSurfaceRendererDataFromMainColumnSurface } from './main-column-surface-adapter';

describe('PDF file routing', () => {
  it('resolves .pdf to the dedicated file surface', () => {
    expect(resolveWorkspaceFileSurfaceKind('/book/report.pdf')).toBe('pdf');
    expect(resolveWorkspaceFileSurfaceKind('/book/report.PDF')).toBe('pdf');
  });

  it('turns the generic external-file surface into the PDF renderer input', () => {
    const data = workspaceSurfaceRendererDataFromMainColumnSurface({
      kind: 'unavailable-file',
      instanceKey: 'pdf:1',
      fileIdentity: { path: '/book/report.pdf', displayId: 'display:/book/report.pdf' },
      scopePath: '/book',
      props: { isExternalDocument: true },
    });
    expect(data).toEqual({
      kind: 'file-pdf',
      fileIdentity: { path: '/book/report.pdf', displayId: 'display:/book/report.pdf' },
      scopePath: '/book',
    });
  });

  it('carries the one-shot PDF page anchor through to the renderer input', () => {
    const data = workspaceSurfaceRendererDataFromMainColumnSurface({
      kind: 'unavailable-file',
      instanceKey: 'pdf:2',
      fileIdentity: { path: '/book/report.pdf', displayId: 'display:/book/report.pdf' },
      scopePath: '/book',
      props: { isExternalDocument: true, initialPage: 3 },
    });
    expect(data).toMatchObject({ kind: 'file-pdf', initialPage: 3 });
  });

  it('keeps genuinely unsupported files on the unavailable surface', () => {
    const data = workspaceSurfaceRendererDataFromMainColumnSurface({
      kind: 'unavailable-file',
      instanceKey: 'bin:1',
      fileIdentity: { path: '/book/archive.bin', displayId: 'display:/book/archive.bin' },
      scopePath: '/book',
      props: { isExternalDocument: true },
    });
    expect(data.kind).toBe('file-unavailable');
  });
});
