import { openUrl } from '@platform/tauri/opener';
import {
  isRelativePathHref,
  legacyWebHref,
  resolveEditorLocalHref,
  type EditorLinkContext,
} from '@features/editor/editor-link-resolution';
import { normalizePlainLinkHref } from '@features/editor/extensions/markdown-link/markdown-link-markdown';
import { navigateToHeadingAnchor } from '@features/editor/components/heading-anchor-navigation';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { translate } from '@/lib/i18n';
import { toast } from '@/lib/toast';

function notifyLinkFailure(): void {
  toast.error(translate(getCurrentAppLanguage(), 'errors.friendly.linkOpen'));
}

async function openExternalLink(href: string): Promise<void> {
  try {
    await openUrl(href);
  } catch (error) {
    console.error('Failed to open external link:', error);
    notifyLinkFailure();
  }
}

/** Navigate an editor link without changing its stored destination. */
export async function openEditorLink(
  rawHref: string | null,
  href: string,
  editorDom: HTMLElement,
  context?: EditorLinkContext,
): Promise<void> {
  if (href.startsWith('#')) {
    toast.info(translate(getCurrentAppLanguage(), 'editor.link.currentDocument'));
    navigateToHeadingAnchor(editorDom, href);
    return;
  }

  const correctedHref = legacyWebHref(rawHref);
  if (correctedHref) {
    await openExternalLink(correctedHref);
    return;
  }

  const target = context ? resolveEditorLocalHref(rawHref, context.documentPath) : null;
  const pathShaped = isRelativePathHref(rawHref);
  if (target && context?.openLocalPath) {
    try {
      await context.openLocalPath(target);
    } catch (error) {
      console.error('Failed to open local document link:', error);
      notifyLinkFailure();
    }
    return;
  }
  if (pathShaped) {
    notifyLinkFailure();
    return;
  }
  await openExternalLink(target ? normalizePlainLinkHref(rawHref) : href);
}
