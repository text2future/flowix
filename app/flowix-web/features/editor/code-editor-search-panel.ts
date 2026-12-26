import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  replaceAll,
  replaceNext,
  SearchQuery,
  setSearchQuery,
} from '@codemirror/search';
import type { EditorView, Panel, ViewUpdate } from '@codemirror/view';
import { cn } from '@/lib/utils';
import { INPUT_CLASS } from '@shared/ui/input-styles';

const searchInputClass = cn(INPUT_CLASS, 'cm-code-search-input min-w-0 bg-transparent');
type SearchOption = 'caseSensitive' | 'regexp' | 'wholeWord';

export interface CodeEditorSearchPanelLabels {
  search: string;
  replace: string;
  replaceWith: string;
  replaceAll: string;
  previous: string;
  next: string;
  close: string;
  toggleReplace: string;
  options: string;
  matchCase: string;
  regularExpression: string;
  wholeWord: string;
}

function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const paths: Record<string, string[]> = {
    chevronRight: ['m9 18 6-6-6-6'],
    chevronDown: ['m6 9 6 6 6-6'],
    up: ['m18 15-6-6-6 6'],
    down: ['m6 9 6 6 6-6'],
    close: ['M18 6 6 18', 'm6 6 12 12'],
  };

  for (const d of paths[name] ?? []) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  svg.classList.add('cm-code-search-icon');
  return svg;
}

function makeButton(
  label: string,
  iconName: string | null,
  onClick: () => void,
  className = '',
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `cm-code-search-icon-button ${className}`.trim();
  button.title = label;
  button.setAttribute('aria-label', label);
  if (iconName) button.append(icon(iconName));
  button.addEventListener('click', onClick);
  return button;
}

export class CodeEditorSearchPanel implements Panel {
  readonly dom: HTMLDivElement;
  readonly top = true;
  readonly optionsDOM = document.createElement('div');
  readonly replaceButton: HTMLButtonElement;
  readonly replaceAllButton: HTMLButtonElement;

  private readonly searchInput = document.createElement('input');
  private readonly replaceInput = document.createElement('input');
  private readonly resultCount = document.createElement('span');
  private readonly replaceRow = document.createElement('div');
  private readonly details = document.createElement('div');
  private readonly replaceToggle: HTMLButtonElement;
  private readonly previousButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly queryListeners = new Set<() => void>();
  private query: SearchQuery;
  private expanded = false;
  private readonly onDestroy?: (panel: CodeEditorSearchPanel) => void;

  constructor(
    private readonly view: EditorView,
    private readonly getLabels: () => CodeEditorSearchPanelLabels,
    onDestroy?: (panel: CodeEditorSearchPanel) => void,
  ) {
    this.onDestroy = onDestroy;
    this.query = getSearchQuery(view.state);
    this.dom = document.createElement('div');
    this.dom.className = 'cm-code-search-panel editor-search-panel-enter';
    this.dom.setAttribute('role', 'group');

    const searchRow = document.createElement('div');
    searchRow.className = 'cm-code-search-row';

    this.replaceToggle = makeButton('', 'chevronRight', () => {
      this.expanded = !this.expanded;
      this.updateDisclosureState();
    });
    this.searchInput.type = 'text';
    this.searchInput.className = searchInputClass;
    this.searchInput.name = 'search';
    this.searchInput.setAttribute('main-field', 'true');
    this.searchInput.autocomplete = 'off';
    this.searchInput.spellcheck = false;
    this.searchInput.addEventListener('input', () => this.commitQuery());
    this.searchInput.addEventListener('keydown', (event) => this.handleKeyDown(event));

    this.resultCount.className = 'cm-code-search-count';
    this.resultCount.setAttribute('aria-live', 'polite');
    const searchField = document.createElement('div');
    searchField.className = 'cm-code-search-field';
    searchField.append(this.searchInput, this.resultCount);

    this.previousButton = makeButton('', 'up', () => findPrevious(this.view));
    this.nextButton = makeButton('', 'down', () => findNext(this.view));
    this.closeButton = makeButton('', 'close', () => closeSearchPanel(this.view), 'cm-code-search-close');
    searchRow.append(
      this.replaceToggle,
      searchField,
      this.previousButton,
      this.nextButton,
      this.closeButton,
    );

    this.replaceRow.className = 'cm-code-search-expanded-row';
    this.replaceInput.type = 'text';
    this.replaceInput.className = searchInputClass;
    this.replaceInput.name = 'replace';
    this.replaceInput.autocomplete = 'off';
    this.replaceInput.addEventListener('input', () => this.commitQuery());
    this.replaceInput.addEventListener('keydown', (event) => this.handleKeyDown(event));
    const replaceField = document.createElement('div');
    replaceField.className = 'cm-code-search-field';
    replaceField.append(this.replaceInput);
    this.replaceButton = makeButton('', null, () => replaceNext(this.view));
    this.replaceAllButton = makeButton('', null, () => replaceAll(this.view));
    this.replaceRow.append(replaceField, this.replaceButton, this.replaceAllButton);

    this.optionsDOM.className = 'cm-code-search-expanded-row cm-code-search-settings-row';
    this.details.append(this.replaceRow, this.optionsDOM);

    this.dom.addEventListener('keydown', (event) => this.handleKeyDown(event));
    this.dom.append(searchRow, this.details);
    this.refreshLabels();
    this.syncQuery(this.query);
    this.refreshMatchCount();
    this.updateDisclosureState();
    document.addEventListener('pointerdown', this.handleOutsidePointerDown, true);
  }

  private readonly handleOutsidePointerDown = (event: PointerEvent): void => {
    const target = event.target;
    if (target instanceof Node && !this.dom.contains(target)) closeSearchPanel(this.view);
  };

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSearchPanel(this.view);
      return;
    }
    if (event.key !== 'Enter' || (event.target !== this.searchInput && event.target !== this.replaceInput)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.target === this.replaceInput) {
      replaceNext(this.view);
    } else if (event.shiftKey) {
      findPrevious(this.view);
    } else {
      findNext(this.view);
    }
  }

  getQuery = (): SearchQuery => this.query;

  subscribeQuery = (listener: () => void): (() => void) => {
    this.queryListeners.add(listener);
    return () => { this.queryListeners.delete(listener); };
  };

  setOption(option: SearchOption, checked: boolean): void {
    this.commitQuery({ [option]: checked });
  }

  private commitQuery(options: Partial<Pick<SearchQuery, SearchOption>> = {}): void {
    const query = new SearchQuery({
      search: this.searchInput.value,
      replace: this.replaceInput.value,
      caseSensitive: this.query.caseSensitive,
      regexp: this.query.regexp,
      wholeWord: this.query.wholeWord,
      literal: this.query.literal,
      test: this.query.test,
      ...options,
    });
    if (query.eq(this.query)) return;
    this.view.dispatch({ effects: setSearchQuery.of(query) });
  }

  private syncQuery(query: SearchQuery): void {
    this.query = query;
    this.searchInput.value = query.search;
    this.replaceInput.value = query.replace;
    this.queryListeners.forEach(listener => listener());
  }

  private refreshMatchCount(): void {
    const { readOnly } = this.view.state;
    const selection = this.view.state.selection.main;
    let count = 0;
    let currentIndex = -1;
    let nextIndex = -1;

    if (this.query.valid) {
      const cursor = this.query.getCursor(this.view.state);
      while (true) {
        const result = cursor.next();
        if (result.done) break;
        const match = result.value;
        if (match.from === selection.from && match.to === selection.to) currentIndex = count;
        if (nextIndex < 0 && match.from >= selection.from) nextIndex = count;
        count++;
      }
    }

    const index = currentIndex >= 0 ? currentIndex : (nextIndex >= 0 ? nextIndex : 0);
    this.resultCount.textContent = count > 0 ? `${index + 1}/${count}` : '';
    this.resultCount.hidden = count === 0;
    this.previousButton.disabled = count === 0;
    this.nextButton.disabled = count === 0;
    this.replaceButton.disabled = count === 0 || readOnly;
    this.replaceAllButton.disabled = count === 0 || readOnly;
  }

  private updateDisclosureState(): void {
    this.replaceToggle.replaceChildren(icon(this.expanded ? 'chevronDown' : 'chevronRight'));
    this.replaceToggle.setAttribute('aria-expanded', String(this.expanded));
    this.details.hidden = !this.expanded;
  }

  refreshLabels(): void {
    const labels = this.getLabels();
    this.searchInput.placeholder = labels.search;
    this.searchInput.setAttribute('aria-label', labels.search);
    this.replaceInput.placeholder = labels.replaceWith;
    this.replaceInput.setAttribute('aria-label', labels.replaceWith);
    const disclosureLabel = this.view.state.readOnly ? labels.options : labels.toggleReplace;
    this.replaceToggle.title = disclosureLabel;
    this.replaceToggle.setAttribute('aria-label', disclosureLabel);
    this.replaceRow.hidden = this.view.state.readOnly;
    this.previousButton.title = labels.previous;
    this.previousButton.setAttribute('aria-label', labels.previous);
    this.nextButton.title = labels.next;
    this.nextButton.setAttribute('aria-label', labels.next);
    this.closeButton.title = labels.close;
    this.closeButton.setAttribute('aria-label', labels.close);
    this.replaceButton.title = labels.replace;
    this.replaceButton.setAttribute('aria-label', labels.replace);
    this.replaceAllButton.title = labels.replaceAll;
    this.replaceAllButton.setAttribute('aria-label', labels.replaceAll);
  }

  update(update: ViewUpdate): void {
    const queryChanged = update.transactions.some((transaction) =>
      transaction.effects.some((effect) => effect.is(setSearchQuery)),
    );
    if (queryChanged) this.syncQuery(getSearchQuery(update.state));
    const editabilityChanged = update.startState.readOnly !== update.state.readOnly;
    if (queryChanged || update.docChanged || update.selectionSet || editabilityChanged) {
      this.refreshMatchCount();
    }
    if (editabilityChanged) this.refreshLabels();
  }

  mount(): void {
    this.searchInput.focus();
    this.searchInput.select();
  }

  destroy(): void {
    document.removeEventListener('pointerdown', this.handleOutsidePointerDown, true);
    this.onDestroy?.(this);
  }
}
