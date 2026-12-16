import { useUserSettingsStore } from '@features/preferences/store/user-settings-store';
import { FONT_FAMILY_OPTIONS } from '@/lib/constants';
import { fontCache } from '@platform/tauri/client';
export { ensureDownloadedFontRegistered } from '@features/preferences/font-cache';

export function useTypographyFontId(): string | undefined {
  return useUserSettingsStore((state) => {
    const { fontFamily } = state.settings.format;
    return FONT_FAMILY_OPTIONS.find((font) => font.value === fontFamily)?.id;
  });
}

export function beginTypographyFontSelection(): Promise<number> {
  return fontCache.beginSelection();
}

export async function commitTypographyFontSelection(selectionId: number, fontId: string): Promise<boolean> {
  const font = FONT_FAMILY_OPTIONS.find((option) => option.id === fontId);
  if (!font) throw new Error(`Unsupported font id: ${fontId}`);
  const committed = await fontCache.commitSelection(selectionId, font.id, font.value);
  if (!committed) return false;
  useUserSettingsStore.getState().applyTypographyFont(font.id, font.value);
  return true;
}

/** Typography commands used by document chrome. */
export function useEditorFontSize() {
  const fontSize = useUserSettingsStore((state) => state.settings.format.fontSize);
  const updateSettings = useUserSettingsStore((state) => state.updateSettings);
  return { fontSize, setFontSize: (size: number) => updateSettings({ format: { fontSize: size } }) };
}

/** Document typography width controls used by the editor chrome. */
export function useEditorDocumentWidth() {
  const documentWidth = useUserSettingsStore((state) => state.settings.format.documentWidth);
  const updateSettings = useUserSettingsStore((state) => state.updateSettings);
  return {
    documentWidth,
    setDocumentWidth: (width: number) => updateSettings({ format: { documentWidth: width } }),
  };
}

/** First-line indentation control used by the document typography menu. */
export function useEditorFirstLineIndent() {
  const firstLineIndent = useUserSettingsStore((state) => state.settings.format.firstLineIndent);
  const updateSettings = useUserSettingsStore((state) => state.updateSettings);
  return {
    firstLineIndent,
    setFirstLineIndent: (value: 0 | 2) => updateSettings({ format: { firstLineIndent: value } }),
  };
}
