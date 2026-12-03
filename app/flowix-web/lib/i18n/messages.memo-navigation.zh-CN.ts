/**
 * 笔记导航面板 / 抽屉相关文案。
 * 主表被千行闸门冻结，导航面板新增的 aria 标签与 tooltip 落到本分片。
 */
const zhCN = {
  // 抽屉打开时铺满全屏的透明遮罩按钮：点击关闭抽屉。
  "memo.navigation.closeDrawer": "关闭导航",
  // 抽屉 / 侧栏的对话框与分组标题。
  "memo.navigation.notebookNavigation": "笔记本导航",
  // 面板头部的收起按钮（与主表 expandPanel「展开侧栏」成对）。
  "memo.navigation.collapsePanelTooltip": "收起侧栏",
  "memo.navigation.collapsePanel": "收起侧栏",
  // 二级菜单底部的清除操作（标签 / 位置），与筛选面板的「重置」同一位置与样式。
  "memo.navigation.clearValue": "清除",
  // 「位置」二级弹窗的标题：说明这里选的是新建笔记的默认落点。
  "memo.navigation.defaultCreateFolderTitle": "笔记默认创建至",
  // 按文件夹筛选时，新建笔记会落在筛选中选中的文件夹，而不是这里的默认落点。
  "memo.navigation.creationLocationNotice": "当前已按文件夹筛选，笔记将创建到 {path}",
} as const;

export default zhCN;
