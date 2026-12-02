import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backendErrorCode, errorCodeMessageKey } from './error-code-messages';
import { describeError, friendlyErrorMessage } from './friendly-error-message';
import { getMessages, type I18nKey } from './i18n';

const t = (key: I18nKey) => getMessages('zh-CN')[key];

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('backendErrorCode', () => {
  it('reads the `CODE: detail` shape used by wrapped commands', () => {
    expect(backendErrorCode('FILE_EXISTS: File exists')).toBe('FILE_EXISTS');
    expect(backendErrorCode(new Error('DOCUMENT_TOO_LARGE: file exceeds 10485760 bytes')))
      .toBe('DOCUMENT_TOO_LARGE');
    // Error 前缀不影响识别。
    expect(backendErrorCode(new Error('Error: INVALID_FILE_NAME: bad'))).toBe('INVALID_FILE_NAME');
  });

  it('reads the `{ code, message }` shape used by plain commands', () => {
    expect(backendErrorCode({ code: 'FILE_PERMISSION_DENIED' })).toBe('FILE_PERMISSION_DENIED');
    // Node 风格: Error 上挂 code。
    const error = Object.assign(new Error('spawn failed'), { code: 'ENOENT' });
    expect(backendErrorCode(error)).toBe('ENOENT');
  });

  it('finds a code embedded mid-sentence, but never invents one', () => {
    expect(backendErrorCode('rename failed: FILE_EXISTS: /a.md')).toBe('FILE_EXISTS');
    // 传输层「找不到命令」不是文件丢失，不能被当成 code。
    expect(backendErrorCode('Command open_document not found')).toBeNull();
    expect(backendErrorCode('socket hang up')).toBeNull();
    expect(backendErrorCode(undefined)).toBeNull();
  });
});

describe('errorCodeMessageKey', () => {
  it.each([
    ['FILE_EXISTS: File exists', '已存在同名文件或文件夹，请换一个名称'],
    ['FILE_NOT_FOUND: gone', '文件不存在，可能已被移动或删除，请刷新后重试'],
    ['DOCUMENT_TOO_LARGE: file exceeds 10485760 bytes', '文件太大，暂时无法打开'],
    ['IMPORT_FOLDER_TOO_MANY_FILES', '文件夹内文件太多，无法一次导入，请分批导入'],
    ['EXTERNAL_ACCESS_NOT_RETAINED: io error', '无法打开这个文件：Flowix 没能获得长期访问它的权限。把文件放进某个笔记本目录后再打开就可以了'],
  ])('maps %s to its own sentence', (error, expected) => {
    const key = errorCodeMessageKey(error);
    expect(key).not.toBeNull();
    expect(t(key!)).toBe(expected);
  });

  it('leaves unmapped codes to the caller', () => {
    expect(errorCodeMessageKey('SOMETHING_WEIRD: internal')).toBeNull();
  });
});

describe('describeError', () => {
  it('prefers the code copy over the operation copy', () => {
    expect(describeError('FILE_EXISTS: File exists', t, 'memo.fileTree.renameFailed'))
      .toBe('已存在同名文件或文件夹，请换一个名称');
  });

  it('never renders the raw backend text for unknown failures', () => {
    const message = describeError(new Error('io error: cannot bookmark selected file'), t, 'memo.fileTree.renameFailed');
    expect(message).toBe(t('memo.fileTree.renameFailed'));
    expect(message).not.toMatch(/io error|bookmark/);
  });

  it('feeds the same code table into friendlyErrorMessage', () => {
    expect(friendlyErrorMessage('FILE_PERMISSION_DENIED: cannot read', t, 'errors.friendly.fileOpen'))
      .toBe('没有访问这个文件的权限，请在系统设置中授权后重试');
  });

  it('recognizes a full disk even when the backend names no code', () => {
    expect(friendlyErrorMessage('No space left on device', t, 'errors.friendly.generic'))
      .toBe('磁盘空间不足，请清理后重试');
  });
});
