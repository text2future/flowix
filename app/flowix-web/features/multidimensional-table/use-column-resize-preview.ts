import { useCallback, useState } from 'react';

type Preview = { viewId: string; fieldId: string; width: number };

/** Keep the last dragged width visible until the asynchronous save settles. */
export function useColumnResizePreview(saveWidth: (viewId: string, fieldId: string, width: number | null) => Promise<unknown>) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const commit = useCallback(async (viewId: string, fieldId: string, width: number | null) => {
    const pending = width === null ? null : { viewId, fieldId, width };
    setPreview(pending);
    try {
      await saveWidth(viewId, fieldId, width);
    } finally {
      // A later interaction must not be cleared by an earlier save finishing.
      setPreview((current) => current === pending ? null : current);
    }
  }, [saveWidth]);
  return { preview, setPreview, commit };
}
