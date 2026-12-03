import type zhCN from './messages.file-tree.zh-CN';

/**
 * English counterpart of the file-tree message shard. The type annotation keeps
 * its key set aligned with the zh-CN shard at compile time.
 */
const enUS: Record<keyof typeof zhCN, string> = {
  "memo.fileTree.invalidName": "Invalid file name format",
  "memo.fileTree.invalidNameReplaced": "Invalid file name format; it has been replaced automatically.",
  "memo.fileTree.openInLeft": "Open in main workspace",
  "memo.fileTree.openFolderInList": "Open folder in list",
  "memo.fileTree.sectionEmpty": "List is empty",
  "memo.fileTree.sectionEmptyHide": "Hide",
  "memo.fileTree.sectionIntro.agentTitle": "Let AI help",
  "memo.fileTree.sectionIntro.agentDescription": "Use local AI, Flowix AI, or a custom model.",
  "memo.fileTree.sectionIntro.repositoriesTitle": "Repositories and resources",
  "memo.fileTree.sectionIntro.repositoriesDescription": "Manage files and code separately from your workspace while keeping them readable by AI.",
  "memo.fileTree.contentCreationBlocked": "This folder doesn't appear in the note list, so notes and views created here won't show up either.",
  "memo.fileTree.hiddenFolderTitle": "This is a hidden or system folder",
  "memo.fileTree.hiddenFolderNoPreview": "Its contents cannot be shown here.",
  "memo.fileTree.folderUsageSubmenu": "Used for...",
  "memo.fileTree.setAsNotesFolder": "Set as notes folder",
  "memo.fileTree.unsetAsNotesFolder": "Unset notes folder",
  "memo.fileTree.viewAllTooltip": "View all",
  "memo.fileTree.moreSectionActionsTooltip": "Settings",
  "memo.fileTree.addRepositoryTooltip": "New repository",
  "agent.chat.newThreadShort": "New conversation",
};

export default enUS;
