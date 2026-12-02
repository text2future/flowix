import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { STORAGE_KEYS } from '@/lib/constants';

export interface HeadingOutlineStore {
  /**
   * 全局钉住标记：一旦钉住，所有文档的标题目录都保持展示。
   * 故意不按 documentId 区分，切换文档后沿用同一个标记。
   */
  pinned: boolean;
  setPinned: (pinned: boolean) => void;
  togglePinned: () => void;
}

export const useHeadingOutlineStore = create<HeadingOutlineStore>()(
  persist(
    (set) => ({
      pinned: false,
      setPinned: (pinned) => set({ pinned }),
      togglePinned: () => set((state) => ({ pinned: !state.pinned })),
    }),
    {
      name: STORAGE_KEYS.HEADING_OUTLINE,
      partialize: (state) => ({ pinned: state.pinned }),
    },
  ),
);
