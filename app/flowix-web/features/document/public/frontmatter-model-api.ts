/**
 * Frontmatter 文档模型：YAML 解析、属性行读写、修复建议与错误类型。
 *
 * 这是一个纯数据模块（无 React、无 DOM），`features/editor` 的 frontmatter 节点、
 * 属性行编辑器与粘贴规则都通过本入口读写属性行，不再直接依赖
 * `document/properties/frontmatter-model` 的内部路径。
 *
 * 用 `export *` 而不是逐个列名，是因为对消费者来说整个模块就是一个契约单元：
 * 「属性行怎么解析、怎么改写」没有一部分是编辑器不该知道的。若将来模块里出现
 * 仅供 `document` 内部使用的实现，应把它移到本文件之外，而不是在这里删名字。
 */
export * from '../properties/frontmatter-model';
