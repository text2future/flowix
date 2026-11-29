import type { CachedAgentAttachment } from "@platform/tauri/client";

export type AgentInputAttachment = CachedAgentAttachment;

export function isAgentImageAttachment(
  attachment: Pick<AgentInputAttachment, "mimeType">,
): boolean {
  return attachment.mimeType.toLowerCase().startsWith("image/");
}
