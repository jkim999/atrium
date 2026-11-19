import type { Brief, PermissionRequest } from '@shared/schema';
import { type Ref, useMemo, useState } from 'react';
import { useOpenSession } from '../state/open-session';
import { Cards } from './Cards';
import { Conversation, type ConversationHandle } from './Conversation';
import type { Resolution } from './model';
import { answeredQuestions } from './question';

export type ConversationPaneProps = {
  brief: Brief;
  /** The last turn can still return results (see `turnStateOf`). */
  active: boolean;
  permissions: PermissionRequest[];
  resolutions: Record<string, Resolution>;
  ref?: Ref<ConversationHandle>;
};

/**
 * The conversation and its cards. This is the one part of the Session view
 * that reads the timeline items, so a streamed delta re-renders it and nothing
 * beside it: not the header, the Brief or the canvas.
 */
export function ConversationPane({ brief, active, permissions, resolutions, ref }: ConversationPaneProps) {
  const items = useOpenSession((state) => state.items);
  const hasMore = useOpenSession((state) => state.hasMore);
  const loadingOlder = useOpenSession((state) => state.loadingOlder);
  const answers = useOpenSession((state) => state.answers);
  const [olderError, setOlderError] = useState(false);
  const recorded = useMemo(() => answeredQuestions(items), [items]);
  const turnStartedAt = useMemo(() => items.findLast((item) => item.type === 'user' && item.kind === 'prompt')?.at ?? 0, [items]);
  const loadOlder = () => {
    setOlderError(false);
    useOpenSession.getState().loadOlder().catch(() => setOlderError(true));
  };
  return (
    <>
      {olderError && <p className="ses__inline-error" role="alert">Earlier turns could not be loaded. Try "Load earlier" again.</p>}
      <Conversation
        ref={ref}
        items={items}
        brief={brief}
        hasMore={hasMore}
        loadingOlder={loadingOlder}
        onLoadOlder={loadOlder}
        active={active}
        settled={Object.keys(resolutions).length}
      >
        <Cards
          permissions={permissions}
          resolutions={resolutions}
          onDecide={useOpenSession.getState().decide}
          answers={answers}
          recorded={recorded}
          turnStartedAt={turnStartedAt}
        />
      </Conversation>
    </>
  );
}
