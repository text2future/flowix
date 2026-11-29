/**
 * Pure Markdown surgery for legacy embedded conversation cards.
 *
 * Nothing here touches the agent store: the editor runs this on every document
 * open, and a store import would drag the whole session graph into the editor
 * bundle. Promoting the removed cards lives in `promote-removed-thread-cards`.
 */
export interface RemovedEmbeddedThreadCard {
  instanceId: string | null;
  threadId: string | null;
  agentType: string;
  title: string;
}

export interface RemovedEmbeddedThreadCardsResult {
  content: string;
  cards: RemovedEmbeddedThreadCard[];
}

function parseMetadata(value: string): RemovedEmbeddedThreadCard | null {
  try {
    const metadata = JSON.parse(value) as Record<string, unknown>;
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
      return null;
    }
    return {
      instanceId: typeof metadata.instanceId === "string" ? metadata.instanceId : null,
      threadId: typeof metadata.threadId === "string" ? metadata.threadId : null,
      agentType: typeof metadata.agentType === "string" ? metadata.agentType : "pi",
      title: typeof metadata.title === "string" ? metadata.title : "",
    };
  } catch {
    return null;
  }
}

function parseLegacyAttributes(value: string): RemovedEmbeddedThreadCard {
  const attrs: Record<string, string> = {};
  const pattern = /(\w+)="((?:\\"|\\\\|[^"])*)"/g;
  for (const match of value.matchAll(pattern)) {
    attrs[match[1]] = match[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return {
    instanceId: attrs.instanceId || null,
    threadId: attrs.threadId || null,
    agentType: attrs.agentType || "pi",
    title: attrs.title || "",
  };
}

/** Remove legacy serialized editor cards while retaining prose around them. */
export function removeEmbeddedThreadCardsFromMarkdown(
  markdown: string,
): RemovedEmbeddedThreadCardsResult {
  const cards: RemovedEmbeddedThreadCard[] = [];
  const lines = markdown.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const kept: string[] = [];
  let fence: { marker: "`" | "~"; length: number } | null = null;

  const lineText = (line: string) => line.replace(/\r?\n$/, "");
  const consumeCardAndFollowingBlank = (next: number): number => {
    const following = lines[next];
    return following && /^[ \t]*\r?\n$/.test(following) ? next + 1 : next;
  };

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    const text = lineText(line);

    if (fence) {
      kept.push(line);
      const closing = new RegExp(`^ {0,3}${fence.marker === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
      if (closing.test(text)) fence = null;
      index += 1;
      continue;
    }

    const openingFence = /^ {0,3}(`{3,}|~{3,})/.exec(text);
    if (openingFence) {
      kept.push(line);
      fence = { marker: openingFence[1][0] as "`" | "~", length: openingFence[1].length };
      index += 1;
      continue;
    }

    const serializedMarker = /^[ \t]*<!--[ \t]*flowix:agent-thread-card[ \t]+(\{[^\r\n]*\})[ \t]*-->[ \t]*$/.exec(text);
    if (serializedMarker) {
      const card = parseMetadata(serializedMarker[1]);
      if (card) cards.push(card);
      index = consumeCardAndFollowingBlank(index + 1);
      continue;
    }

    const blockMarker = /^[ \t]*:::agent-thread-card([^\r\n]*)$/.exec(text);
    if (blockMarker) {
      let closingIndex = index + 1;
      while (closingIndex < lines.length && !/^[ \t]*:::[ \t]*(?:\r?\n)?$/.test(lineText(lines[closingIndex]))) {
        closingIndex += 1;
      }
      if (closingIndex < lines.length) {
        cards.push(parseLegacyAttributes(blockMarker[1]));
        index = consumeCardAndFollowingBlank(closingIndex + 1);
        continue;
      }
    }

    const legacyMarker = /^[ \t]*::agent-thread-card\{([^}]*)\}[ \t]*$/.exec(text);
    if (legacyMarker) {
      cards.push(parseLegacyAttributes(legacyMarker[1]));
      index = consumeCardAndFollowingBlank(index + 1);
      continue;
    }

    kept.push(line);
    index += 1;
  }

  return { content: kept.join(""), cards };
}
