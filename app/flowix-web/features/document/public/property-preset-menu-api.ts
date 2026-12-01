/**
 * 预设选择菜单（React 组件）的公共入口。
 *
 * 单独一门而不是塞进 `property-model-api`：实测把它并进模型入口会让**启动图**
 * 多 16KB —— `property-model-api` 有一个启动路径上的消费者，于是 Popover +
 * 滚动区跟着进了 `index` chunk，而这个弹层启动时根本不会渲染。数据部分
 * （`getAllPresets` / `PropertyPreset`）仍在模型入口。
 *
 * 和图标三兄弟的区别在量级与归属：这里省下的是 16KB 启动成本，那里牵扯的是整张
 * 500KB 图标表。
 */
export { PropertyPresetMenu } from '../components/property-preset-menu';
