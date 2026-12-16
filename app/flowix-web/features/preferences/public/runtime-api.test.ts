import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getState: vi.fn(), refreshMembership: vi.fn(), updateSettings: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ cloud: { getState: mocks.getState, refreshMembership: mocks.refreshMembership } }));
vi.mock('@features/preferences/store/user-settings-store', () => ({
  useUserSettingsStore: { getState: () => ({ updateSettings: mocks.updateSettings }) },
}));
import { setThemePreference } from './runtime-api';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.updateSettings.mockResolvedValue(undefined);
});

it('uses local membership without waiting for a remote refresh', async () => {
  mocks.getState.mockResolvedValue({ authenticated: true, membership: { active: true, expiresAt: Date.now() + 60_000 } });
  expect(await setThemePreference('everforest')).toBe(true);
  expect(mocks.updateSettings).toHaveBeenCalledWith({ theme: 'everforest' });
  expect(mocks.refreshMembership).not.toHaveBeenCalled();
});

it('rejects expired or logged-out local membership', async () => {
  mocks.getState.mockResolvedValueOnce({ authenticated: true, membership: { active: true, expiresAt: Date.now() - 1 } });
  mocks.getState.mockResolvedValueOnce({ authenticated: false, membership: { active: true, expiresAt: Date.now() + 60_000 } });
  expect(await setThemePreference('everforest')).toBe(false);
  expect(await setThemePreference('everforest')).toBe(false);
  expect(mocks.updateSettings).not.toHaveBeenCalled();
});
