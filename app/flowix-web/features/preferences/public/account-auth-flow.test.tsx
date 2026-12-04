import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountAuthFlow } from './account-auth-flow';

vi.mock('@platform/tauri/client', () => ({ cloud: {} }));
vi.mock('@platform/tauri/event-bus', () => ({ subscribe: () => () => {} }));
vi.mock('@platform/tauri/opener', () => ({ openUrl: vi.fn() }));
vi.mock('@platform/tauri/errors', () => ({ cloudSyncErrorMessage: () => 'ERROR', hasTauriErrorCode: () => false }));
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useRegionStore: (selector: (state: { region: string }) => unknown) => selector({ region: 'mainland' }),
}));
vi.mock('@/lib/store/settings-store', () => {
  const state = { lastAccountEmail: '', setLastAccountEmail: vi.fn() };
  const hook = (selector: (current: typeof state) => unknown) => selector(state);
  Object.assign(hook, { getState: () => state });
  return { useSettingsStore: hook };
});
vi.mock('@features/preferences/hooks/use-cloud-account-state', () => ({
  useCloudAccountState: () => ({ state: { authenticated: false }, loadError: null, applyState: vi.fn(), loading: false }),
}));

const CHOICES_TITLE = 'notebook.cloudLogin.title';
const REGISTER_ENTRY = 'preferences.cloud.registration.startRegister';
const REGISTER_TITLE = 'preferences.cloud.auth.registerTitle';
const LOGIN_ENTRY = 'preferences.cloud.existingAccount';
const LOGIN_TITLE = 'preferences.cloud.auth.loginTitle';
const BACK_LABEL = 'preferences.cloud.auth.back';

let container: HTMLDivElement;
let root: Root;

function textOf(node: ParentNode, selector = 'button, h2, [role="heading"]'): string[] {
  return Array.from(node.querySelectorAll(selector)).map((element) => element.textContent?.trim() ?? '');
}

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.trim() === text);
  if (!button) throw new Error(`button not found: ${text}`);
  return button as HTMLButtonElement;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function renderFlow() {
  await act(async () => {
    root.render(<AccountAuthFlow layout="dialog" />);
  });
}

it('returns to the account chooser after opening registration from it', async () => {
  await renderFlow();
  expect(textOf(container)).toContain(CHOICES_TITLE);

  await act(async () => buttonByText(REGISTER_ENTRY).click());
  expect(textOf(container)).toContain(REGISTER_TITLE);
  expect(textOf(container)).not.toContain(CHOICES_TITLE);

  await act(async () => (container.querySelector(`[aria-label="${BACK_LABEL}"]`) as HTMLElement).click());
  expect(textOf(container)).toContain(CHOICES_TITLE);
  expect(textOf(container)).not.toContain(REGISTER_TITLE);
});

it('returns to the login step when registration was opened from login', async () => {
  await renderFlow();

  await act(async () => buttonByText(LOGIN_ENTRY).click());
  expect(textOf(container)).toContain(LOGIN_TITLE);

  await act(async () => buttonByText(REGISTER_ENTRY).click());
  expect(textOf(container)).toContain(REGISTER_TITLE);

  await act(async () => (container.querySelector(`[aria-label="${BACK_LABEL}"]`) as HTMLElement).click());
  expect(textOf(container)).toContain(LOGIN_TITLE);
  expect(textOf(container)).not.toContain(CHOICES_TITLE);
});

it('returns to the chooser when backing out of the login step', async () => {
  await renderFlow();

  await act(async () => buttonByText(LOGIN_ENTRY).click());
  expect(textOf(container)).toContain(LOGIN_TITLE);

  await act(async () => (container.querySelector(`[aria-label="${BACK_LABEL}"]`) as HTMLElement).click());
  expect(textOf(container)).toContain(CHOICES_TITLE);
  expect(textOf(container)).not.toContain(LOGIN_TITLE);
});
