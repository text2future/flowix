import { describe, expect, it } from 'vitest';
import { describePdfError } from './pdf-errors';

describe('describePdfError', () => {
  it.each([
    ['PDF_TOO_LARGE: file is larger', 'pdf.tooLarge'],
    ['PDF_FORBIDDEN: file is outside its authorized space', 'pdf.forbidden'],
    ['PDF_UNSUPPORTED: only .pdf files are supported', 'pdf.unsupported'],
    ['PDF_UNAVAILABLE: could not open file', 'pdf.unavailable'],
    ['PDF_READ_FAILED: permission denied', 'pdf.unavailable'],
  ])('maps %s to %s', (message, key) => {
    expect(describePdfError(new Error(message)).key).toBe(key);
  });

  it('recognises pdf.js password and invalid-document exceptions by name', () => {
    const password = Object.assign(new Error('No password given'), { name: 'PasswordException' });
    expect(describePdfError(password)).toEqual({ key: 'pdf.passwordProtected', passwordRequired: true });

    const invalid = Object.assign(new Error('Invalid PDF structure'), { name: 'InvalidPDFException' });
    expect(describePdfError(invalid).key).toBe('pdf.invalid');
  });

  it('keeps the raw message as detail for everything else', () => {
    expect(describePdfError(new Error('boom'))).toEqual({ key: 'pdf.previewFailed', fallbackText: 'boom' });
  });

  it('handles non-error rejections', () => {
    expect(describePdfError(undefined)).toEqual({ key: 'pdf.previewFailed', fallbackText: undefined });
  });
});
