/**
 * 「当前有没有打开的文档」—— 格式菜单可用性的唯一信号。
 *
 * 为什么单独一层: 这个事实住在工作区 (主栏解析出的文档路径), 而要用它的是
 * 菜单模型。让 shortcuts 去读工作区 store 会把浏览列整条依赖拉进启动图,
 * 所以方向照旧反过来 —— 持有路径的一方 (shell 的 `use-file-menu-commands`)
 * 写, 菜单模型读。和 `share-services-store` 同一个理由、同一条方向。
 *
 * 默认 true: 菜单在第一帧就应该按「有文档」建, 等 shell 报上来再纠正。反过来
 * 的话, 明明开着文档也会先闪一下灰掉的格式菜单。
 */
import { create } from 'zustand';

interface DocumentPresenceState {
  hasDocument: boolean;
}

const useDocumentPresenceStore = create<DocumentPresenceState>(() => ({
  hasDocument: true,
}));

/** 菜单模型用的读口 (布尔值, 可直接进 effect 依赖)。 */
export function useDocumentPresent(): boolean {
  return useDocumentPresenceStore((state) => state.hasDocument);
}

/** 写入当前文档存在性 (由 shell 在文档切换时调用)。 */
export function setDocumentPresent(hasDocument: boolean): void {
  const current = useDocumentPresenceStore.getState();
  if (current.hasDocument === hasDocument) return;
  useDocumentPresenceStore.setState({ hasDocument });
}
