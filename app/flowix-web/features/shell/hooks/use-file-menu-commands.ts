'use client';

/**
 * 文件菜单命令的接收端（打开 / 共享 / 导出 / 打印）。
 *
 * 导入不在这里: 它由笔记本文件树自己实现 —— 那里才持有 `refresh`，导入完成
 * 必须让树立刻反映新文件。其余命令都落在「主栏文档」上, 因此这个 hook 挂在
 * 主布局里, 和 `useDocumentCommands` 使用同一份当前文档状态。
 *
 * 菜单只发意图 (见 features/shortcuts/file-menu-command.ts), 这里负责把意图
 * 翻译成既有实现: 打开复用工作区的 openDocumentFile, 导出 / 打印复用文档命令,
 * 共享交给系统共享面板。
 */

import { useEffect } from 'react';

import { dialogs, windows } from '@platform/tauri/client';
import { isTauriDesktopRuntime } from '@platform/tauri/runtime';
import {
  FILE_MENU_COMMAND_EVENT,
  SHARE_SERVICE_COMMAND_EVENT,
  type FileMenuCommand,
} from '@features/shortcuts/public/file-menu-command-api';
import { NO_SHARE_SERVICES, setShareServices } from '@features/shortcuts/public/share-services-api';
import { setDocumentPresent } from '@features/shortcuts/public/document-presence-api';
import { openDocumentFile } from '@features/workspace/public/document-open-api';
import { useI18n } from '@/lib/i18n';
import { createLogger } from '@/lib/logger';
import { toast } from '@/lib/toast';

const logger = createLogger('file-menu');

export interface FileMenuCommandHandlers {
  /** 主栏当前文档; 导出 / 打印 / 共享都只对它生效。 */
  currentDocumentPath: string | null;
  /** 导出 / 打印本身是异步的 (弹面板 + 等用户操作), 这里不 await。 */
  onExportMarkdown: () => void | Promise<void>;
  onExportWord: () => void | Promise<void>;
  onExportPdf: () => void | Promise<void>;
  onPrint: () => void | Promise<void>;
}

export function useFileMenuCommands({
  currentDocumentPath,
  onExportMarkdown,
  onExportWord,
  onExportPdf,
  onPrint,
}: FileMenuCommandHandlers): void {
  const { t } = useI18n();

  /**
   * 把「有没有文档」同步给菜单模型 —— 格式菜单按它决定是否整组灰掉。
   *
   * 与共享渠道分开: 存在性是同步可得的事实, 不必等系统回话, 所以它不跟渠道
   * 那一趟异步请求绑在一起 (否则打开文档时会先看到一瞬灰掉的格式菜单)。
   */
  useEffect(() => {
    setDocumentPresent(currentDocumentPath !== null);
  }, [currentDocumentPath]);

  /**
   * 把当前文档可用的系统共享渠道喂给菜单模型。
   *
   * 「共享」在菜单里是二级菜单时 (有渠道), 用户看到的是 AirDrop / 邮件 / 信息
   * 这些具体目标; 没有文档时退回普通入口。所以切换文档就得重新问系统 —— 渠道
   * 清单是 `NSSharingService` 按真实文件算出来的, 不是静态表。
   *
   * 拉取失败不打扰用户: 要等到他真去点「共享」才可能察觉, 那时再报错。
   */
  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    let disposed = false;

    if (!currentDocumentPath) {
      setShareServices(null, NO_SHARE_SERVICES);
      return;
    }

    void windows
      .listShareServices(currentDocumentPath)
      .then((services) => {
        if (disposed) return;
        setShareServices(currentDocumentPath, services);
      })
      .catch((error: unknown) => {
        logger.warn('listing share services failed', { error, currentDocumentPath });
        if (!disposed) setShareServices(currentDocumentPath, NO_SHARE_SERVICES);
      });

    return () => {
      disposed = true;
    };
  }, [currentDocumentPath]);

  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    let disposed = false;

    /** 第一个文件进主栏, 其余进副栏 —— 和拖入一批文件时的分配一致。 */
    const openSelectedFiles = async () => {
      const filePaths = await dialogs.selectFiles({ multiple: true });
      if (!filePaths?.length || disposed) return;
      for (const [index, filePath] of filePaths.entries()) {
        try {
          const result = await openDocumentFile(filePath, index === 0 ? 0 : 1);
          // 用户在前一个文件的选择里取消, 后面的不再弹。
          if (result.status === 'cancelled') return;
        } catch (error) {
          logger.warn('opening selected file failed', { error, filePath });
          toast.error(t('menu.file.openFailed'));
          return;
        }
      }
    };

    const shareCurrentDocument = async () => {
      if (!currentDocumentPath) {
        toast.error(t('menu.file.shareEmpty'));
        return;
      }
      try {
        await windows.shareFile(currentDocumentPath);
      } catch (error) {
        logger.warn('opening system share sheet failed', { error, currentDocumentPath });
        toast.error(t('menu.file.shareFailed'));
      }
    };

    /** 共享二级菜单: 用户已经在菜单里选定渠道, 直接投递, 不再弹面板。 */
    const shareWithService = async (serviceKey: string) => {
      if (!currentDocumentPath) {
        toast.error(t('menu.file.shareEmpty'));
        return;
      }
      try {
        await windows.shareFileWithService(currentDocumentPath, serviceKey);
      } catch (error) {
        logger.warn('sharing with menu service failed', { error, serviceKey, currentDocumentPath });
        toast.error(t('menu.file.shareFailed'));
      }
    };

    const onShareService = (event: Event) => {
      const serviceKey = (event as CustomEvent<{ serviceKey?: string }>).detail?.serviceKey;
      if (!serviceKey) return;
      void shareWithService(serviceKey);
    };

    const onCommand = (event: Event) => {
      const command = (event as CustomEvent<FileMenuCommand>).detail;
      switch (command?.kind) {
        case 'open':
          void openSelectedFiles();
          return;
        case 'share':
          void shareCurrentDocument();
          return;
        case 'export-markdown':
          void onExportMarkdown();
          return;
        case 'export-word':
          void onExportWord();
          return;
        case 'export-pdf':
          void onExportPdf();
          return;
        case 'print':
          void onPrint();
          return;
        default:
          // 导入类命令由文件树自己接管, 这里不响应。
          return;
      }
    };

    window.addEventListener(FILE_MENU_COMMAND_EVENT, onCommand);
    window.addEventListener(SHARE_SERVICE_COMMAND_EVENT, onShareService);
    return () => {
      disposed = true;
      window.removeEventListener(FILE_MENU_COMMAND_EVENT, onCommand);
      window.removeEventListener(SHARE_SERVICE_COMMAND_EVENT, onShareService);
    };
  }, [currentDocumentPath, onExportMarkdown, onExportPdf, onExportWord, onPrint, t]);
}
