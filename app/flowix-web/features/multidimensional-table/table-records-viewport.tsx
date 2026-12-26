import { useImperativeHandle, useLayoutEffect, type ComponentProps, type ReactNode, type Ref, type RefObject } from 'react';
import { useTableVirtualWindow, type TableVirtualSegment } from './use-table-virtual-window';

export interface TableRecordsViewportControls {
  scrollToRecord: (id: string) => boolean;
  remeasure: () => void;
}

type TableRecordsViewportProps = {
  controlsRef: Ref<TableRecordsViewportControls>;
  scrollRoot: HTMLDivElement | null;
  bodyRef: RefObject<HTMLTableSectionElement | null>;
  minWidth: number;
  virtual: boolean;
  recordIds: readonly string[];
  retainedIds: readonly string[];
  onWindowChange?: (segments: TableVirtualSegment[]) => void;
  tableProps: ComponentProps<'table'>;
  bodyProps: ComponentProps<'tbody'>;
  header: ReactNode;
  columnResizeOverlay: ReactNode;
  renderRows: (segments: TableVirtualSegment[], measure: (element: HTMLTableRowElement | null) => void) => ReactNode;
};

/** Keep scroll-driven renders in the records viewport. */
export function TableRecordsViewport({
  controlsRef, scrollRoot, bodyRef, minWidth, virtual, recordIds, retainedIds, onWindowChange,
  tableProps, bodyProps, header, columnResizeOverlay, renderRows,
}: TableRecordsViewportProps) {
  const { segments, totalSize, measureElement, scrollToRecord, remeasure } = useTableVirtualWindow({
    ids: recordIds, scrollRoot, bodyRef, enabled: virtual, retainedIds, overscan: 6,
  });
  useImperativeHandle(controlsRef, () => ({ scrollToRecord, remeasure }), [scrollToRecord, remeasure]);
  useLayoutEffect(() => {
    if (virtual) onWindowChange?.(segments);
  }, [onWindowChange, segments, virtual]);

  return <div className="relative w-full" style={{
    minWidth,
    // Keep the scroll range while WebKit replaces the rows and spacers.
    minHeight: virtual ? totalSize : undefined,
  }}>
    <table {...tableProps}>
      {header}
      <tbody {...bodyProps} ref={bodyRef}>{renderRows(segments, measureElement)}</tbody>
    </table>
    {columnResizeOverlay}
  </div>;
}
