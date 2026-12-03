/** PDF 打开失败的文案映射：Rust 侧错误前缀 + pdf.js 的异常类型。 */

export interface PdfErrorDescription {
  key: string;
  fallbackText?: string;
  /** 需要用户输入密码时，错误态可以提示这一点。 */
  passwordRequired?: boolean;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

export function describePdfError(error: unknown): PdfErrorDescription {
  const message = errorMessage(error);
  const name = errorName(error);
  if (message.includes('PDF_TOO_LARGE')) return { key: 'pdf.tooLarge' };
  if (message.includes('PDF_FORBIDDEN')) return { key: 'pdf.forbidden' };
  if (message.includes('PDF_UNSUPPORTED')) return { key: 'pdf.unsupported' };
  if (message.includes('PDF_UNAVAILABLE') || message.includes('PDF_READ_FAILED')) {
    return { key: 'pdf.unavailable' };
  }
  if (name === 'PasswordException' || message.includes('PasswordException')) {
    return { key: 'pdf.passwordProtected', passwordRequired: true };
  }
  if (name === 'InvalidPDFException' || message.includes('InvalidPDFException')) {
    return { key: 'pdf.invalid' };
  }
  return {
    key: 'pdf.previewFailed',
    fallbackText: message.replace(/^PDF_[A-Z_]+:\s*/, '') || undefined,
  };
}
