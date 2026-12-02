// PostCSS 管线。`editorScopePlugin` 给编辑器样式统一加 Agent 边界守卫，
// 源码里不再手写 `:where(:not(.agent-conversation-surface, ...))`，
// 规则与原因见 scripts/editor-css-scope.mjs。
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { editorScopePlugin } from './scripts/editor-css-scope.mjs';

export default {
  plugins: [
    // 先加守卫再交给 tailwind / autoprefixer：后两步只生成工具类与前缀，
    // 不会拆分选择器，守卫能稳定留在目标复合选择器上。
    editorScopePlugin(),
    tailwindcss(),
    autoprefixer(),
  ],
};
