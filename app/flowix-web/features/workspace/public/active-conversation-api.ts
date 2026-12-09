/** Workspace surface state consumed by the agent task panel and conversation list. */
import { useColumnNavigation } from '@features/workspace/store/column-navigation';

/** Highlight follows the conversation currently shown in the middle column. */
export function useActiveAgentConversationInstanceId(): string | null {
  return useColumnNavigation(0, (navigation) => (
    navigation.current?.target.kind === 'agent-conversation' ? navigation.current.target.instanceId : null
  ));
}
