/**
 * 删除预设的确认弹窗。
 *
 * 预设被表格和偏好设置两处管理，弹窗本身是同一份实现，所以作为公开组件导出，
 * 而不是让调用方去 import 私有文件。
 */
export { DeletePresetDialog } from '../delete-preset-dialog';
