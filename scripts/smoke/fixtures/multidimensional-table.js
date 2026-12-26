import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { checkAsync, assert, installCrashGuard, report } from './harness.js';
import { installTauriStub } from '../shims/tauri-stub.js';

installCrashGuard();
installTauriStub();
document.documentElement.dataset.platform = 'mac';
const { createTableDocument, parseTableDocument, serializeTableDocument } = await import('@features/multidimensional-table/model');
const { TableDocumentView } = await import('@features/multidimensional-table/table-document-view');
const { usePropertyPresetStore } = await import('@features/properties/property-preset-store');
usePropertyPresetStore.setState({ loaded: true, registry: { fields: [] } });

const rootElement = document.getElementById('root');
// Give the isolated table the same fixed viewport on both engines.
const viewportStyle = document.createElement('style');
viewportStyle.textContent = '#root .multidimensional-table__surface .overlay-scrollbar { height: 600px; }';
document.head.append(viewportStyle);
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const percentile = (values, fraction) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
};
const rowSelector = 'tr[data-table-record]';
const recordId = (index) => `rec_${index.toString(16).padStart(32, '0')}`;
const options = new URLSearchParams(location.search);
const traceMisses = options.has('trace');

function describeWindow(scroller, x, y) {
  const rows = [...scroller.querySelectorAll(rowSelector)];
  const hit = document.elementFromPoint(x, y);
  const bounds = rows.map((row) => ({ index: Number(row.dataset.index), rect: row.getBoundingClientRect() }));
  const coveringRow = bounds.find(({ rect }) => rect.top <= y && y < rect.bottom);
  const nearestAbove = bounds.findLast(({ rect }) => rect.bottom <= y);
  const nearestBelow = bounds.find(({ rect }) => rect.top > y);
  return {
    scrollTop: Math.round(scroller.scrollTop),
    firstIndex: rows[0]?.dataset.index,
    lastIndex: rows.at(-1)?.dataset.index,
    firstRowTop: rows[0] && Math.round(rows[0].getBoundingClientRect().top - y),
    lastRowBottom: rows.at(-1) && Math.round(rows.at(-1).getBoundingClientRect().bottom - y),
    bodyTop: rows[0] && Math.round(rows[0].parentElement.getBoundingClientRect().top - y),
    coveringIndex: coveringRow?.index,
    nearestGapPx: nearestAbove && nearestBelow && Math.round(nearestBelow.rect.top - nearestAbove.rect.bottom),
    hit: hit?.tagName ?? null,
    hitIsSpacer: hit?.closest('tr')?.getAttribute('aria-hidden') === 'true',
  };
}

function fixture(count) {
  const table = createTableDocument();
  const fields = table.dataset.schema.fields;
  for (let index = 1; index <= 8; index += 1) {
    fields.push({
      id: `fld_${index.toString(16).padStart(32, '0')}`,
      type: 'Text',
      property_key: `field_${index}`,
    });
  }
  const view = table.views.items[0];
  view.sort = [];
  view.config.visible_fields = fields.map(({ id }) => id);
  table.dataset.records.include = Array.from({ length: count }, (_, index) => ({
    id: recordId(index),
    note_path: `notes/note-${index}.md`,
    updated_at: '2026-12-01T00:00:00.000Z',
  }));
  const notes = table.dataset.records.include.map(({ note_path }, index) => ({
    relativePath: note_path,
    title: `Note ${index}`,
    updatedAt: 0, createdAt: 0, preview: '', thumbnail: null, favorited: false,
    icon: null, colors: [], tags: [], todos: [], agents: [],
    properties: Object.fromEntries(fields.slice(1).map(({ property_key }) => [property_key, `Value ${index} ${property_key}`])),
  }));
  return { yaml: serializeTableDocument(table), notes };
}

const metrics = [];
for (const count of options.has('interaction') ? [] : [190, 1000, 5000]) {
  await checkAsync(`${count} records keep a bounded window and reach both endpoints`, async () => {
    const { yaml, notes } = fixture(count);
    const fallbackInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, params) => {
      if (command === 'read_external_document') return yaml;
      if (command === 'scan_collection_note_directory') return notes;
      if (command === 'recover_collection_note_moves') return [];
      return fallbackInvoke(command, params);
    };
    const root = createRoot(rootElement);
    try {
      const start = performance.now();
      root.render(createElement(TableDocumentView, {
        filePath: '/fixture/books.index.yaml', notebookPath: '/fixture', notebookId: 'smoke',
        showNavigation: false, editable: false,
      }));
      let firstRow;
      while (!(firstRow = rootElement.querySelector(rowSelector)) && performance.now() - start < 5000) await nextFrame();
      assert(firstRow, `No table row was rendered: ${rootElement.textContent.slice(0, 300)}`);
      const firstRowMs = Number((performance.now() - start).toFixed(2));
      const scroller = firstRow.closest('.overlay-scrollbar');
      await nextFrame();
      await nextFrame();
      assert(scroller && scroller.clientHeight > 0 && scroller.scrollHeight > scroller.clientHeight, 'Missing measured scroll viewport');
      const tableStyle = getComputedStyle(firstRow.closest('table'));
      assert(tableStyle.borderCollapse === 'collapse' && tableStyle.tableLayout === 'fixed',
        'The benchmark must load the production table layout utilities');
      assert(rootElement.querySelector(`[data-table-record="${recordId(0)}"]`), 'First record is missing');
      const frames = [];
      let maxMountedRows = 0;
      let emptyCenterFrames = 0;
      let scrollFrames = 0;
      const misses = [];
      const nativeScrollDelays = [];
      const windowUpdateDelays = [];
      const scrollToWindowDelays = [];
      const hitTestDurations = [];
      const viewport = scroller.getBoundingClientRect();
      const centerX = viewport.left + 80;
      const centerY = viewport.top + viewport.height / 2;
      let lastScroll;
      let lastWindowChange;
      const trackScroll = () => { lastScroll = { time: performance.now(), offset: scroller.scrollTop }; };
      const observer = traceMisses ? new MutationObserver(() => { lastWindowChange = performance.now(); }) : null;
      if (observer) {
        observer.observe(firstRow.parentElement, { childList: true });
        // Capture before the virtualizer's scroll listener can synchronously commit.
        scroller.addEventListener('scroll', trackScroll, { capture: true, passive: true });
      }
      const sample = (started, elapsedMs) => ({
        elapsedMs,
        ...describeWindow(scroller, centerX, centerY),
        lastScrollOffset: lastScroll?.offset,
        lastScrollMs: lastScroll && Math.round(lastScroll.time - started),
        lastWindowChangeMs: lastWindowChange === undefined ? undefined : Math.round(lastWindowChange - started),
      });
      try {
        for (let trial = 0; trial <= 5; trial += 1) {
          let previous = await nextFrame();
          for (let step = 0; step <= 24; step += 1) {
            const progress = step <= 12 ? step / 12 : (24 - step) / 12;
            const target = progress * (scroller.scrollHeight - scroller.clientHeight);
            const requestTime = traceMisses ? performance.now() : 0;
            scroller.scrollTop = target;
            const applied = scroller.scrollTop;
            let timestamp = await nextFrame();
            if (trial) {
              frames.push(timestamp - previous);
              scrollFrames += 1;
              const beforeHitTest = traceMisses ? performance.now() : 0;
              const center = document.elementFromPoint(centerX, centerY);
              if (traceMisses) {
                hitTestDurations.push(performance.now() - beforeHitTest);
                if (lastScroll?.time >= requestTime) nativeScrollDelays.push(lastScroll.time - requestTime);
                if (lastWindowChange >= requestTime) windowUpdateDelays.push(lastWindowChange - requestTime);
                if (lastScroll?.time >= requestTime && lastWindowChange >= lastScroll.time) {
                  scrollToWindowDelays.push(lastWindowChange - lastScroll.time);
                }
              }
              if (!center?.closest(rowSelector)) {
                emptyCenterFrames += 1;
                const missedAt = timestamp;
                const firstSampleMs = traceMisses ? Math.round(performance.now() - requestTime) : null;
                const samples = traceMisses ? [sample(requestTime, 0)] : [];
                let recovered = false;
                // Hold the position so a later jump cannot mask an empty viewport.
                for (let frame = 0; frame < 3; frame += 1) {
                  timestamp = await nextFrame();
                  if (traceMisses) samples.push(sample(requestTime, Math.round(timestamp - missedAt)));
                  recovered = Boolean(document.elementFromPoint(centerX, centerY)?.closest(rowSelector));
                  if (recovered) break;
                }
                if (traceMisses) misses.push({ trial, step, target: Math.round(target), firstSampleMs, samples });
                assert(recovered, `Jump to ${Math.round(target)} left the viewport center without a record for three subsequent frames`);
              }
            }
            previous = timestamp;
            maxMountedRows = Math.max(maxMountedRows, scroller.querySelectorAll(rowSelector).length);
            if (step === 12 || step === 24) {
              await nextFrame();
              await nextFrame();
              const expected = step === 12 ? count - 1 : 0;
              const rowIndices = [...scroller.querySelectorAll(rowSelector)].map((row) => row.dataset.index);
              assert(scroller.querySelector(`[data-table-record="${recordId(expected)}"]`),
                `Did not reach record ${expected}: requested ${target}, applied ${applied}, offset ${scroller.scrollTop}/${scroller.scrollHeight - scroller.clientHeight}, overflow ${getComputedStyle(scroller).overflowY}, rows ${rowIndices[0]}–${rowIndices.at(-1)}`);
              previous = await nextFrame();
            }
          }
        }
      } finally {
        observer?.disconnect();
        if (observer) scroller.removeEventListener('scroll', trackScroll, true);
      }
      assert(maxMountedRows <= 80, `Unexpected window size: ${maxMountedRows} mounted rows`);
      const continuous = [];
      let continuousMisses = 0;
      if (count === 5000) {
        for (const direction of [1, -1]) {
          let previous = await nextFrame();
          for (let step = 0; step < 24; step += 1) {
            scroller.scrollTop += direction * 240;
            const timestamp = await nextFrame();
            continuous.push(timestamp - previous);
            previous = timestamp;
            const center = document.elementFromPoint(centerX, centerY)?.closest(rowSelector);
            if (!center) continuousMisses += 1;
          }
        }
        assert(continuousMisses === 0, `Continuous scrolling missed ${continuousMisses} viewport centers`);
      }
      metrics.push({
        count, firstRowMs, maxMountedRows, scrollFrames, emptyCenterFrames,
        frameP95Ms: percentile(frames, 0.95), frameP99Ms: percentile(frames, 0.99),
        ...(continuous.length ? { continuous: {
          samples: continuous.length, centerMisses: continuousMisses,
          frameP95Ms: percentile(continuous, 0.95), frameP99Ms: percentile(continuous, 0.99),
        } } : {}),
        ...(traceMisses ? {
          misses,
          traceP95Ms: {
            nativeScroll: percentile(nativeScrollDelays, 0.95),
            windowUpdate: percentile(windowUpdateDelays, 0.95),
            scrollToWindow: percentile(scrollToWindowDelays, 0.95),
            hitTest: percentile(hitTestDurations, 0.95),
          },
        } : {}),
      });
    } finally {
      root.unmount();
      window.__TAURI_INTERNALS__.invoke = fallbackInvoke;
    }
  });
}

async function waitFor(check, message) {
  const deadline = performance.now() + 3000;
  let value = check();
  while (!value && performance.now() < deadline) {
    await nextFrame();
    value = check();
  }
  assert(value, typeof message === 'function' ? message() : message);
  return value;
}

await checkAsync('an edit survives scrolling away and a drag can cross a virtual window', async () => {
  const { notes, yaml } = fixture(190);
  const originalNote = '---\nfield_1: Original\n---\n\nBody to preserve.\n';
  const filePath = '/interaction/books.index.yaml';
  const notePath = '/interaction/notes/note-0.md';
  let savedNote;
  let savedTable;
  const documentCommands = [];
  const fallbackInvoke = window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke = async (command, params) => {
    if (command === 'read_external_document') return savedTable?.content ?? yaml;
    if (command === 'scan_collection_note_directory') return notes;
    if (command === 'recover_collection_note_moves') return [];
    if (command.includes('document') && documentCommands.length < 20) documentCommands.push(`${command} ${params?.filePath ?? ''}`);
    if (command === 'read_document' && params.filePath === notePath) return originalNote;
    if ((command === 'write_document' || command === 'write_external_document') && params.filePath === notePath) {
      savedNote = params;
      return { status: 'saved', path: notePath, content: params.content, modifiedAt: 1 };
    }
    if (command === 'write_external_document' && params.filePath === filePath) {
      savedTable = params;
      return { status: 'saved', content: params.content };
    }
    return fallbackInvoke(command, params);
  };
  const root = createRoot(rootElement);
  try {
    root.render(createElement(TableDocumentView, {
      filePath, notebookPath: '/interaction', notebookId: 'smoke-interaction', showNavigation: false,
    }));
    const rowAt = (index) => rootElement.querySelector(`[data-table-record="${recordId(index)}"]`);
    const originalRow = await waitFor(() => rowAt(0), 'First editable row did not render');
    const scroller = originalRow.closest('.overlay-scrollbar');
    const edit = originalRow.querySelector('button[aria-label="编辑文本"]');
    assert(edit, 'Text cell is missing its keyboard-focusable editor control');
    edit.focus({ preventScroll: true });
    assert(document.activeElement === edit, 'Could not focus the text cell');
    edit.click();
    const input = await waitFor(() => document.querySelector('textarea[aria-label="文本内容"]'), 'Text editor did not open');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Saved after scrolling');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextFrame();
    scroller.scrollTop = 3500;
    await waitFor(() => savedNote, () =>
      `Scrolling the edited row offscreen did not submit the note (scrollTop ${scroller.scrollTop}, editor open ${input.isConnected}, IPC ${documentCommands.join(', ')})`);
    assert(savedNote.content.includes('field_1: Saved after scrolling') && savedNote.content.endsWith('Body to preserve.\n'),
      'The persisted edit did not preserve the revised field and the note body');
    await waitFor(() => !document.querySelector('textarea[aria-label="文本内容"]'), 'Text editor remained open after scrolling');

    scroller.scrollTop = 0;
    const source = await waitFor(() => rowAt(0), 'Could not scroll back to the edited record');
    await waitFor(() => source.textContent.includes('Saved after scrolling'), 'Edited value was lost after returning to the row');
    const handle = source.querySelector('[data-row-drag-handle]');
    const viewport = scroller.getBoundingClientRect();
    const x = viewport.left + 80;
    const initialY = source.getBoundingClientRect().top + 12;
    const pointer = (target, type, y) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0,
      clientX: x, clientY: y,
    }));
    assert(handle, 'Row drag handle is missing');
    pointer(handle, 'pointerdown', initialY);
    pointer(window, 'pointermove', initialY + 24);
    await waitFor(() => source.hasAttribute('data-row-dragging-source'), 'Row drag did not start');
    scroller.scrollTop = 3500;
    const anchor = await waitFor(() => {
      const row = document.elementFromPoint(x, viewport.top + viewport.height / 2)?.closest(rowSelector);
      return row && Number(row.dataset.index) > 50 ? row : null;
    }, 'Drag did not reach rows beyond the original virtual window');
    const bounds = anchor.getBoundingClientRect();
    assert(bounds.top >= viewport.top && bounds.top < viewport.bottom - 25, 'Drop anchor is outside the viewport');
    pointer(window, 'pointermove', bounds.top + 3);
    pointer(window, 'pointerup', bounds.top + 3);
    await waitFor(() => savedTable, 'Dropping in the later window did not save the order');
    assert(savedTable.expectedContent === yaml, 'Drag did not use the original table content as its write guard');
    const ordered = parseTableDocument(savedTable.content).dataset.records.include.map(({ id }) => id);
    assert(ordered.length === notes.length && new Set(ordered).size === notes.length, 'Drag duplicated or removed a record');
    const targetIndex = ordered.indexOf(anchor.dataset.tableRecord);
    assert(targetIndex > 0 && ordered[targetIndex - 1] === recordId(0), 'The dragged row was not inserted before its drop anchor');
  } finally {
    root.unmount();
    window.__TAURI_INTERNALS__.invoke = fallbackInvoke;
  }
});
report({ metrics });
