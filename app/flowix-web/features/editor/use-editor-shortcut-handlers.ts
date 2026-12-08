import { useEffect, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { pushHandler } from '@/lib/shortcuts';
import { selectEditableDocumentContent } from '@features/editor/extensions/frontmatter/frontmatter';
import { applyBlockquote, applyListType } from '@features/editor/extensions/lists/list-transforms';
import { insertTableTemplate } from '@features/editor/extensions/table/table-templates';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';

export function useEditorShortcutHandlers(editorRef: RefObject<Editor | null>, handleSearchPanelOpenChange: (open: boolean) => void) {
  // 把 editor.find / editor.undo / editor.redo 以及块级格式 action 的实例级
  // handler 注册到全局 handler-registry。组件卸载时 pop 走 — 命令面板
  // (Phase 3) 仍能从 registry 读到 action 列表, 但 run 落到空栈, 行为退化
  // 为 no-op。编辑器命令附带真实 DOM focus 检查，避免多列同时挂载时把
  // 命令发给最后挂载而非当前活动的编辑器。
  //
  useEffect(() => {
    const editorIsFocused = () => {
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed) return false;
      try {
        return editor.view.hasFocus();
      } catch {
        return false;
      }
    };
    const pops = [
      pushHandler('editor.selectAll', () => {
        const editor = editorRef.current;
        if (!editor) return false;
        return selectEditableDocumentContent(editor);
      }, { isActive: editorIsFocused }),
      pushHandler('editor.find', () => {
        handleSearchPanelOpenChange(true);
      }, { isActive: editorIsFocused }),
      pushHandler('editor.undo', () => {
        return editorRef.current?.commands.undo() ?? false;
      }, { isActive: editorIsFocused }),
      pushHandler('editor.redo', () => {
        return editorRef.current?.commands.redo() ?? false;
      }, { isActive: editorIsFocused }),
      // 块元素切换 (⌘1-4 / ⌘0 / ⌘⇧7-9) — 与 drag-context-menu items.tsx
      // 里的菜单项一一对应, 走同一组 Tiptap chain().focus().toggleXxx() 命令。
      // focus() 先调用是为了: 用户可能从标题输入框等地方按快捷键,
      // focus 保证命令落到编辑器内的当前 block。
      pushHandler('editor.setHeading1', () => {
        editorRef.current?.chain().focus().toggleHeading({ level: 1 }).run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.setHeading2', () => {
        editorRef.current?.chain().focus().toggleHeading({ level: 2 }).run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.setHeading3', () => {
        editorRef.current?.chain().focus().toggleHeading({ level: 3 }).run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.setHeading4', () => {
        editorRef.current?.chain().focus().toggleHeading({ level: 4 }).run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.setParagraph', () => {
        editorRef.current?.chain().focus().setParagraph().run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleBulletList', () => {
        if (editorRef.current) applyListType(editorRef.current, 'bulletList');
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleOrderedList', () => {
        if (editorRef.current) applyListType(editorRef.current, 'orderedList');
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleTaskList', () => {
        if (editorRef.current) applyListType(editorRef.current, 'taskList');
      }, { isActive: editorIsFocused }),
      // 行内格式 —— 与气泡菜单 (selection-bubble-menu.tsx) 调同一组
      // chain().focus().toggleXxx(), 保证「菜单 / 快捷键 / 气泡」三处行为一致。
      // toggle 语义: 已加粗则取消, 否则加粗。
      pushHandler('editor.toggleBold', () => {
        editorRef.current?.chain().focus().toggleBold().run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleItalic', () => {
        editorRef.current?.chain().focus().toggleItalic().run();
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleUnderline', () => {
        editorRef.current?.chain().focus().toggleUnderline().run();
      }, { isActive: editorIsFocused }),
      // 引用优先走 applyBlockquote: 它会把「列表项 → 引用」这类嵌套结构处理成
      // 替换而非套一层, 与气泡菜单 / 拖拽菜单一致; 普通段落则退化成 toggle。
      pushHandler('editor.toggleBlockquote', () => {
        if (editorRef.current) applyBlockquote(editorRef.current);
      }, { isActive: editorIsFocused }),
      pushHandler('editor.toggleCodeBlock', () => {
        editorRef.current?.chain().focus().toggleCodeBlock().run();
      }, { isActive: editorIsFocused }),
      // 表格: 与 slash 菜单同一个模板入口 (默认样式 + 列宽自适应 + 光标落在
      // 首个空单元格)。已在表格内时 insertTableTemplate 自己返回 false。
      pushHandler('editor.insertTable', () => {
        if (editorRef.current) {
          insertTableTemplate(editorRef.current, 'default', { language: getCurrentAppLanguage() });
        }
      }, { isActive: editorIsFocused }),
      // 图片: 与 slash 菜单「图片」同一条上传链路 —— 扩展负责选文件、落盘、
      // 插入, 这里只负责触发。
      pushHandler('editor.insertImage', () => {
        editorRef.current?.commands.openFileDialog({ accept: 'image/*', multiple: true });
      }, { isActive: editorIsFocused }),
    ];
    return () => {
      for (const pop of pops) pop();
    };
  }, [handleSearchPanelOpenChange]);

}
