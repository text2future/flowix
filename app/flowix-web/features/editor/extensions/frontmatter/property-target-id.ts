/**
 * 属性区的路由标识。
 *
 * 常驻编辑器让 Editor 跨文档存活之后，这个标识会随当前文档变化，
 * 所以既接受固定值，也接受 getter；比较时现取，避免沿用上一篇文档的标识。
 */
export type PropertyTargetIdSource = string | (() => string | undefined) | undefined;

export function resolvePropertyTargetId(source: PropertyTargetIdSource): string | undefined {
  return typeof source === 'function' ? source() : source;
}
