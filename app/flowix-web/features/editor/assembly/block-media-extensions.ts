import type { AnyExtension, Extensions } from '@tiptap/core';

import { ProtectedComment } from '../extensions/protected-comment/protected-comment';
import { PreservedHtmlBlock, PreservedHtmlInline } from '../extensions/preserved-html/preserved-html';
import { CustomComponentBlock } from '../extensions/custom-component/custom-component-block';
import { AttachmentLink } from '@features/editor/extensions/attachment-link';
import { LinkSelectionHighlight, MarkdownLink } from '@features/editor/extensions/markdown-link/markdown-link';
import { MathBlock } from '@features/editor/extensions/math-block/math-block';
import { WebCard } from '@features/editor/extensions/web-card/web-card';
import { VideoEmbed } from '../extensions/video-embed/node';
import { PdfEmbed } from '../extensions/pdf-embed/node';
import { TableReference } from '@features/multidimensional-table/public/reference-node-api';
import { MediaLibraryReference } from '@features/media-library/public/reference-node-api';
import { WorkDocumentsReference } from '@features/work-documents/public/reference-api';
import { FlowixHighlight } from '@features/editor/extensions/flowix-text-mark/flowix-text-mark';
import { createTablePlugin } from '@features/editor/extensions/table/table-plugin';
import type { TablePluginOptions } from '@features/editor/extensions/table/table-plugin';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { translate } from '@/lib/i18n/provider';
import type { ResolvedExtensionContext } from './extension-context';

function tableControlLabels(): NonNullable<TablePluginOptions['labels']> {
  // The edge buttons are plain DOM created by the plugin, so they cannot read
  // i18n at render time. Labels are resolved when the editor is built — the
  // same tradeoff `insertTableTemplate` makes for template cell text.
  const language = getCurrentAppLanguage();
  return {
    insertColumnAfter: translate(language, 'editor.table.insertColumnAfter'),
    insertRowAfter: translate(language, 'editor.table.insertRowAfter'),
    reorderColumn: translate(language, 'editor.table.reorderColumn'),
    reorderRow: translate(language, 'editor.table.reorderRow'),
  };
}

/**
 * Block-level nodes that wrap foreign content: preserved HTML, comments,
 * attachments, embeds, references and tables.
 *
 * `codeBlockExtension` is a parameter because the caller picks the shiki
 * variant; the default lives in the registry facade.
 */
export function createBlockMediaExtensions(
  { context, getContext }: ResolvedExtensionContext,
  codeBlockExtension: AnyExtension,
): Extensions {
  return [
    ProtectedComment,
    PreservedHtmlBlock.configure({ getImageContext: context.getImageContext }),
    PreservedHtmlInline.configure({ getImageContext: context.getImageContext }),
    CustomComponentBlock,
    AttachmentLink.configure({ getContext, getImageContext: context.getImageContext }),
    MarkdownLink,
    LinkSelectionHighlight,
    codeBlockExtension.configure({ traceId: context.transitionId }),
    MathBlock,
    WebCard,
    VideoEmbed,
    PdfEmbed.configure({
      getImageContext: context.getImageContext,
      getLinkContext: context.getLinkContext,
    }),
    TableReference,
    MediaLibraryReference,
    WorkDocumentsReference,
    FlowixHighlight.configure({ multicolor: true }),
    createTablePlugin({ labels: tableControlLabels() }),
  ];
}
