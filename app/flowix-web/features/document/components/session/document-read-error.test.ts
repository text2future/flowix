import { describe, expect, it } from 'vitest';
import { isMissingDocumentError, readFailureMessage } from './document-read-error';

// 后端文案是这里的契约：措辞变了，映射就要跟着改。
const message = (error: unknown) => readFailureMessage(error, 'zh-CN');

describe('readFailureMessage', () => {
  it('turns a refused security-scoped bookmark into an actionable message', () => {
    // 用户实际看到的原始错误：macOS 没能为外部文件建立书签授权。
    expect(message(new Error(
      'EXTERNAL_ACCESS_NOT_RETAINED: failed to retain external document bookmark: io error: cannot bookmark selected file',
    ))).toBe('无法打开这个文件：Flowix 没能获得长期访问它的权限。把文件放进某个笔记本目录后再打开就可以了。');
    // 旧版后端还没有错误码，靠措辞也得认出来。
    expect(message(new Error('failed to retain external document access: io error: nope')))
      .toContain('没能获得长期访问它的权限');
  });

  it('maps the other known failures to their own copy', () => {
    expect(message(new Error('path is outside its authorized scope'))).toContain('尚未获得访问授权');
    expect(message(new Error('DOCUMENT_READ_PERMISSION_DENIED: failed to read /a.md: permission denied')))
      .toContain('无权读取此文件');
    expect(message(new Error('external document is unavailable: /a.md'))).toContain('文件不存在');
    expect(message(new Error('target is a directory'))).toContain('不是受支持的文本文件');
  });

  it('maps a named backend code before falling back to wording', () => {
    expect(message(new Error('DOCUMENT_TOO_LARGE: file exceeds 10485760 bytes'))).toBe('文件太大，暂时无法打开');
  });

  it('never shows the raw reason for an unknown failure', () => {
    // 未识别的错误只说「无法打开」，原始串只进日志。
    expect(message(new Error('socket hang up'))).toBe('无法打开这个文件，请重试');
  });
});

describe('isMissingDocumentError', () => {
  it('only treats explicitly missing files as deleted', () => {
    expect(isMissingDocumentError(new Error('ENOENT: no such file or directory'))).toBe(true);
    expect(isMissingDocumentError(new Error('external document is unavailable: /a.md'))).toBe(true);
    // 传输层的「找不到命令」不能当成笔记被删。
    expect(isMissingDocumentError(new Error('Command open_document not found'))).toBe(false);
  });
});
