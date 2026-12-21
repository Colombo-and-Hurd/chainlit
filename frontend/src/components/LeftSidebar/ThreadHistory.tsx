import { uniqBy } from 'lodash';
import { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRecoilState, useRecoilValue } from 'recoil';

import {
  ChainlitContext,
  IPageInfo,
  IThread,
  threadHistoryState,
  useChatMessages
} from '@chainlit/react-client';

import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu
} from '@/components/ui/sidebar';

import { ThreadList } from './ThreadList';
import {
  UNGROUPED,
  chatGroupsApi,
  chatGroupsState,
  chatSortState
} from './chatOrganization';
import { useChatOrganization } from './useChatOrganization';

const BATCH_SIZE = 35;
let _scrollTop = 0;

export function ThreadHistory() {
  const navigate = useNavigate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const apiClient = useContext(ChainlitContext);
  const { firstInteraction, messages, threadId } = useChatMessages();
  const [threadHistory, setThreadHistory] = useRecoilState(threadHistoryState);
  const [error, setError] = useState<string>();
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isFetching, setIsFetching] = useState(false);
  const [shouldLoadMore, setShouldLoadMore] = useState(false);
  const prevMessageCountRef = useRef(0);
  // Merlin (AST-585): with the server's chat-groups API the main list shows ungrouped chats in the
  // chosen order; without it ('off') the sidebar lists threads exactly as before.
  const groups = useRecoilValue(chatGroupsState);
  const sort = useRecoilValue(chatSortState);
  const [groupsApi, setGroupsApi] = useState<'pending' | 'on' | 'off'>(
    groups ? 'on' : 'pending'
  );
  const { loadGroups, resetGroupThreads, patchThread } = useChatOrganization();
  const sortRef = useRef(sort);

  useEffect(() => {
    let cancelled = false;
    loadGroups().then((available) => {
      if (!cancelled) setGroupsApi(available ? 'on' : 'off');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore scroll position
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = _scrollTop;
    }
  }, []);

  // Handle first interaction
  useEffect(() => {
    const handleFirstInteraction = async () => {
      if (!firstInteraction) return;

      const isActualResume =
        firstInteraction === 'resume' &&
        messages[0]?.output.toLowerCase() !== 'resume';

      if (isActualResume) return;

      await fetchThreads(undefined, true);

      const currentPage = new URL(window.location.href);
      if (threadId && currentPage.pathname === '/') {
        navigate(`/thread/${threadId}`);
      }
    };

    handleFirstInteraction();
  }, [firstInteraction]);

  // Reorder thread to top when a new message is sent in the current thread
  useEffect(() => {
    const currentCount = messages.length;
    const prevCount = prevMessageCountRef.current;
    prevMessageCountRef.current = currentCount;

    if (
      threadId &&
      currentCount > prevCount &&
      prevCount > 0 &&
      threadHistory?.threads
    ) {
      const lastMessage = messages[currentCount - 1];
      if (lastMessage?.type === 'user_message' && groupsApi === 'on') {
        patchThread(threadId, { lastActivityAt: new Date().toISOString() });
      } else if (lastMessage?.type === 'user_message') {
        setThreadHistory((prev) => {
          if (!prev?.threads) return prev;
          const threadIndex = prev.threads.findIndex((t) => t.id === threadId);
          if (threadIndex <= 0) return prev; // Already at top or not found
          const updatedThreads = [...prev.threads];
          updatedThreads[threadIndex] = {
            ...updatedThreads[threadIndex],
            createdAt: new Date().toISOString()
          };
          return { ...prev, threads: updatedThreads };
        });
      }
    }
  }, [messages.length, threadId]);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollHeight, clientHeight, scrollTop } = scrollRef.current;
    const atBottom = scrollTop + clientHeight >= scrollHeight - 10;

    _scrollTop = scrollTop;
    setShouldLoadMore(atBottom);
  };

  const fetchThreads = async (
    cursor?: string | number,
    isLoadingMore = false
  ) => {
    try {
      setIsLoadingMore(!!cursor || isLoadingMore);
      setIsFetching(!cursor && !isLoadingMore);

      let pageInfo: IPageInfo;
      let data: IThread[];
      if (groupsApi === 'on') {
        const page = await chatGroupsApi.listThreads(apiClient, {
          sort: sortRef.current,
          group: UNGROUPED,
          cursor: cursor ? Number(cursor) : 0,
          limit: BATCH_SIZE
        });
        data = page.threads;
        pageInfo = {
          hasNextPage: page.nextCursor != null,
          endCursor:
            page.nextCursor != null ? String(page.nextCursor) : undefined
        };
      } else {
        ({ pageInfo, data } = await apiClient.listThreads(
          { first: BATCH_SIZE, cursor },
          {}
        ));
      }

      setError(undefined);

      // Prevent duplicate threads
      const allThreads = uniqBy(
        cursor ? threadHistory?.threads?.concat(data) : data,
        'id'
      );

      if (allThreads) {
        setThreadHistory((prev) => ({
          ...prev,
          pageInfo,
          threads: allThreads
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      setShouldLoadMore(false);
      setIsLoadingMore(false);
      setIsFetching(false);
    }
  };

  // Initial fetch, once it is known which API lists the threads
  useEffect(() => {
    if (
      groupsApi !== 'pending' &&
      !isFetching &&
      !threadHistory?.threads &&
      !error
    ) {
      fetchThreads();
    }
  }, [groupsApi, isFetching, threadHistory, error]);

  // A new sort order reloads the main list and the open groups from the server
  useEffect(() => {
    if (sortRef.current === sort) return;
    sortRef.current = sort;
    if (groupsApi !== 'on') return;
    resetGroupThreads();
    _scrollTop = 0;
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    fetchThreads();
  }, [sort, groupsApi]);

  // Handle infinite scroll
  useEffect(() => {
    if (threadHistory?.pageInfo) {
      const { hasNextPage, endCursor } = threadHistory.pageInfo;

      if (shouldLoadMore && !isLoadingMore && hasNextPage && endCursor) {
        fetchThreads(endCursor);
      }
    }
  }, [shouldLoadMore, isLoadingMore, threadHistory]);

  return (
    <SidebarContent onScroll={handleScroll} ref={scrollRef}>
      <SidebarGroup>
        <SidebarMenu>
          {threadHistory ? (
            <div id="thread-history" className="flex-grow">
              <ThreadList
                threadHistory={threadHistory}
                error={error}
                isFetching={isFetching}
                isLoadingMore={isLoadingMore}
              />
            </div>
          ) : null}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
  );
}
