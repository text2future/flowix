/**
 * File-tree rename messages, split out of the frozen main table.
 *
 * The main `messages.*` tables are frozen at a hard line limit; new file-tree
 * copy lives here so adding a message never grows them again.
 */
const zhCN = {
  "memo.fileTree.invalidName": "文件名称格式非法",
  "memo.fileTree.invalidNameReplaced": "文件名称格式非法，已自动替换",
  // 文件树的对话行 / 仓库文档默认在右栏（Browser）打开，行菜单保留回左栏（Work）的入口。
  "memo.fileTree.openInLeft": "在左栏打开",
  // 文件夹行的「在列表中打开」快捷入口（右上箭头）：复用 folder-collection 视图，按该文件夹作为位置过滤。
  "memo.fileTree.openFolderInList": "在列表中打开文件夹",
  // 分区（对话 / 视图 / 仓库）内容为空时的一行空状态：左侧提示 + 右侧「隐藏」。
  "memo.fileTree.sectionEmpty": "列表为空",
  "memo.fileTree.sectionEmptyHide": "隐藏",
  "memo.fileTree.sectionIntro.agentTitle": "使用 AI 对话",
  "memo.fileTree.sectionIntro.agentDescription": "支持本地 AI、Flowix AI 服务或自定义模型。",
  "memo.fileTree.sectionIntro.repositoriesTitle": "仓库和资料",
  "memo.fileTree.sectionIntro.repositoriesDescription": "管理资料、代码等内容，不干扰空间，但 AI 始终可阅读。",
  // 规则排除的目录（隐藏文件夹 / 依赖目录）不进笔记索引，在那里新建笔记或视图会立刻从列表里消失。
  "memo.fileTree.contentCreationBlocked": "该文件夹不会出现在笔记列表里，在这里新建的笔记和视图也不会显示",
  // 打开被规则排除的文件夹时，用这行提示替代「如何显示当前文件夹？」选择界面。
  "memo.fileTree.hiddenFolderTitle": "这是一个隐藏文件夹或系统文件夹",
  "memo.fileTree.hiddenFolderNoPreview": "无法透视查看其中的内容",
  // 文件夹右键「用于...」二级菜单：把文件夹指定为新建笔记的默认落点。
  "memo.fileTree.folderUsageSubmenu": "用于...",
  "memo.fileTree.setAsNotesFolder": "设为笔记文件夹",
  "memo.fileTree.unsetAsNotesFolder": "取消笔记文件夹",
  // 分区标题栏图标按钮的 tooltip 短文案（长文案仍作 aria-label）。
  "memo.fileTree.viewAllTooltip": "查看全部",
  "memo.fileTree.moreSectionActionsTooltip": "设置",
  "memo.fileTree.addRepositoryTooltip": "新仓库",
  "agent.chat.newThreadShort": "新对话",
} as const;

export default zhCN;
