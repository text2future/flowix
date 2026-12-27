'use client';

import { useState } from 'react';
import { TrashIcon } from '@phosphor-icons/react';
import { Plus } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { DEFAULT_AI_MEMORY_LOCATIONS, DEFAULT_USER_SETTINGS, memorySubfolder, type AiMemoryLocation } from '@/lib/constants';
import { useUserSettingsStore } from '@features/preferences/store/user-settings-store';
import { FIELD_INPUT_CLASS, SectionHeader } from '@features/preferences/sections/primitives';
import { useComposingValue } from '@shared/hooks/use-composing-value';
import { Button } from '@shared/ui/button';
import { Input } from '@shared/ui/input';
import { Textarea } from '@shared/ui/textarea';

const MEMORY_PATH_INVALID_CHARACTERS = /[\\<>:"|?*`]/;

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => character.charCodeAt(0) <= 0x1f);
}

function isEditableMemoryPath(path: string): boolean {
  return !path.startsWith('/')
    && !path.includes('//')
    && !hasControlCharacter(path)
    && !MEMORY_PATH_INVALID_CHARACTERS.test(path)
    && !path.split('/').some((segment) =>
      segment === '.' || segment === '..' || segment.endsWith('.') || segment.endsWith(' '),
    );
}

function createLocationId(): string {
  return `custom-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

function fitScenarioTextarea(element: HTMLTextAreaElement | null): void {
  if (!element) return;
  element.style.height = 'auto';
  element.style.height = `${element.scrollHeight}px`;
}

export function MemoryPreferencesTab() {
  const { t, language } = useI18n();
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const root = useUserSettingsStore((state) => state.settings.aiMemoryFolder.trim() || 'Memory');
  const subfolder = (id: string) => root + '/' + memorySubfolder(id, language);
  const defaults = new Map([
    ['general', { name: t('preferences.memory.locations.general'), path: root }],
    ['solution', { name: t('preferences.memory.locations.solution'), path: subfolder('solution') }],
    ['workflow', { name: t('preferences.memory.locations.workflow'), path: subfolder('workflow') }],
    ['output', { name: t('preferences.memory.locations.output'), path: 'Output' }],
    ['resources', { name: t('preferences.memory.locations.resources'), path: 'Resources' }],
    ['temp', { name: t('preferences.memory.locations.temp'), path: 'Temp' }],
    ['task', { name: t('preferences.memory.locations.task'), path: subfolder('task') }],
  ]);
  const locations = useUserSettingsStore((state) => state.settings.aiMemoryLocations);
  const personality = useUserSettingsStore((state) => state.settings.aiPersonality);
  const updateSettings = useUserSettingsStore((state) => state.updateSettings);
  const personalityValue = personality === DEFAULT_USER_SETTINGS.aiPersonality
    ? t('preferences.memory.personality.default')
    : personality;
  const personalityInput = useComposingValue(personalityValue, (value) => {
    void updateSettings({ aiPersonality: value });
  });

  const updateLocation = (id: string, updates: Partial<AiMemoryLocation>) => {
    void updateSettings({
      aiMemoryLocations: locations.map((location) =>
        location.id === id ? { ...location, ...updates } : location,
      ),
    });
  };

  const addLocation = () => {
    void updateSettings({
      aiMemoryLocations: [...locations, { id: createLocationId(), name: '', path: '' }],
    });
  };

  const removeLocation = (id: string) => {
    void updateSettings({ aiMemoryLocations: locations.filter((location) => location.id !== id) });
  };

  return (
    <section className="space-y-5">
      <SectionHeader
        title={t('preferences.memory.title')}
        description={t('preferences.memory.description')}
      />

      <div className="space-y-3">
        <div className="hidden grid-cols-[minmax(0,10fr)_minmax(0,9fr)_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 sm:grid">
          <span className="text-xs font-medium text-[var(--muted-foreground)]">
            {t('preferences.memory.columns.scene')}
          </span>
          <span className="text-xs font-medium text-[var(--muted-foreground)]">
            {t('preferences.memory.columns.folder')}
          </span>
          <span aria-hidden="true" />
        </div>
        {locations.map((location) => {
          const isGeneral = location.id === 'general';
          const builtin = DEFAULT_AI_MEMORY_LOCATIONS.find(({ id }) => id === location.id);
          const preset = defaults.get(location.id);
          const name = preset && location.name === builtin?.name ? preset.name : location.name;
          const defaultPath = preset ? preset.path + '/' : '';
          const nameInputId = `ai-memory-name-${location.id}`;
          const pathInputId = `ai-memory-path-${location.id}`;

          return (
            <div
              key={location.id}
              className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[minmax(0,10fr)_minmax(0,9fr)_minmax(0,1fr)] sm:gap-x-3 sm:gap-y-1.5"
            >
              <div className="min-w-0">
                <span className="mb-1 block text-xs text-[var(--muted-foreground)] sm:hidden">
                  {t('preferences.memory.columns.scene')}
                </span>
                <div className="flex min-w-0 items-center gap-2">
                  {preset && name && name !== preset.name && (
                    <span className="max-w-[45%] shrink-0 truncate rounded-md bg-[var(--muted)] px-1.5 py-0.5 text-xs text-[var(--muted-foreground)]" title={preset.name}>
                      {preset.name}
                    </span>
                  )}
                  <Textarea
                    id={nameInputId}
                    ref={fitScenarioTextarea}
                    aria-label={t('preferences.memory.locations.name')}
                    className={`${FIELD_INPUT_CLASS} min-h-8 min-w-0 flex-1 resize-y rounded-xl py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
                    rows={1}
                    value={name}
                    placeholder={t('preferences.memory.locations.namePlaceholder')}
                    maxLength={30}
                    autoComplete="off"
                    onChange={(event) => {
                      fitScenarioTextarea(event.currentTarget);
                      const nameValue = event.target.value;
                      if (!hasControlCharacter(nameValue) && !/[/\\]/.test(nameValue)) {
                        updateLocation(location.id, { name: nameValue });
                      }
                    }}
                    onBlur={() => {
                      const nameValue = location.name.trim();
                      if (!nameValue && builtin) {
                        updateLocation(location.id, { name: builtin.name });
                      } else if (nameValue !== location.name) {
                        updateLocation(location.id, { name: nameValue });
                      }
                    }}
                  />
                </div>
              </div>
              {!isGeneral && (
                <label htmlFor={pathInputId} className="sr-only">
                  {`${name || t('preferences.memory.locations.name')} ${t('preferences.memory.locations.path')}`}
                </label>
              )}
              <div className="min-w-0">
                <span className="mb-1 block text-xs text-[var(--muted-foreground)] sm:hidden">
                  {t('preferences.memory.columns.folder')}
                </span>
                <div className="relative min-w-0 w-full">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-[var(--brand)]">
                    {t('preferences.memory.locations.notebookPrefix')}/
                  </span>
                  <Input
                    id={pathInputId}
                    aria-label={isGeneral ? name : `${name || t('preferences.memory.locations.name')} ${t('preferences.memory.locations.path')}`}
                    className={`${FIELD_INPUT_CLASS} h-8 w-full ${language === 'zh-CN' ? 'pl-16' : 'pl-[88px]'}`}
                    value={pathDrafts[location.id] ?? (location.path || defaultPath)}
                    placeholder={t('preferences.memory.locations.pathPlaceholder')}
                    maxLength={512}
                    autoComplete="off"
                    spellCheck={false}
                    onFocus={() => {
                      setPathDrafts((drafts) => drafts[location.id] !== undefined
                        ? drafts
                        : { ...drafts, [location.id]: location.path || defaultPath });
                    }}
                    onChange={(event) => {
                      const path = event.target.value;
                      if (isEditableMemoryPath(path)) {
                        setPathDrafts((drafts) => ({ ...drafts, [location.id]: path }));
                        updateLocation(location.id, { path });
                      }
                    }}
                    onBlur={() => {
                      const path = location.path.trim().replace(/\/+$/, '');
                      if (path !== location.path) {
                        updateLocation(location.id, { path });
                      }
                      setPathDrafts((drafts) => {
                        const next = { ...drafts };
                        delete next[location.id];
                        return next;
                      });
                    }}
                  />
                </div>
              </div>
              {location.id === 'general' ? (
                <span className="hidden size-7 sm:block" aria-hidden="true" />
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="rounded-lg"
                  aria-label={t('preferences.memory.locations.remove')}
                  onClick={() => removeLocation(location.id)}
                >
                  <TrashIcon aria-hidden="true" />
                </Button>
              )}
            </div>
          );
        })}
      </div>

      <Button
        type="button"
        variant="outline"
        className="h-8 gap-0.5"
        style={{ marginTop: '20px' }}
        onClick={addLocation}
      >
        <Plus className="size-3.5" aria-hidden="true" />
        {t('preferences.memory.locations.add')}
      </Button>

      <div className="space-y-3" style={{ marginTop: '40px' }}>
        <SectionHeader title={t('preferences.memory.personality.title')} />
        <Textarea
          aria-label={t('preferences.memory.personality.title')}
          className={`${FIELD_INPUT_CLASS} min-h-24 resize-y rounded-xl`}
          placeholder={t('preferences.memory.personality.placeholder')}
          maxLength={500}
          value={personalityInput.value}
          onChange={personalityInput.onChange}
          onCompositionStart={personalityInput.onCompositionStart}
          onCompositionEnd={personalityInput.onCompositionEnd}
        />
      </div>

      <aside
        role="note"
        className="space-y-2"
      >
        <h4 className="text-sm font-medium text-[var(--muted-foreground)]">
          {t('preferences.memory.guide.title')}
        </h4>
        <p className="text-sm text-[var(--muted-foreground)]">
          {t('preferences.memory.guide.lead')}
        </p>
        <ul className="flex flex-col items-start gap-2 text-sm text-[var(--muted-foreground)]">
          <li className="w-fit max-w-full rounded-[8px_16px_8px_8px] bg-[var(--muted)] px-3 py-2">
            {t('preferences.memory.guide.plan')}
          </li>
          <li className="w-fit max-w-full rounded-[8px_16px_8px_8px] bg-[var(--muted)] px-3 py-2">
            {t('preferences.memory.guide.workflow')}
          </li>
          <li className="w-fit max-w-full rounded-[8px_16px_8px_8px] bg-[var(--muted)] px-3 py-2">
            {t('preferences.memory.guide.pitfall')}
          </li>
        </ul>
      </aside>
    </section>
  );
}
