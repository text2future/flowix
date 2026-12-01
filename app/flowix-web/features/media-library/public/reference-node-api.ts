/**
 * 媒体库「引用节点」的公共入口 —— 只导出 Tiptap 节点。
 *
 * 刻意不在这里顺带导出选择器：编辑器注册节点时会**静态**引用本文件，而
 * `media-library-reference-picker` 是只在用户打开 slash 菜单点击时才需要的
 * 重模块（它的依赖链会一路拉到属性图标表）。两者放同一个入口，等于给编辑器
 * 首开包加一条自己并不需要的边。选择器走 `reference-picker-api`，由调用方
 * 动态 import。
 */
export { MediaLibraryReference } from '../media-library-reference-node';
