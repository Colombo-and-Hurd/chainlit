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
  chatGroupsState,
  chatSortState,
  mainListReloadState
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
  const { loadGroups, loadMainPage, resetGroupThreads, patchThread } =
    useChatOrganization();
  const sortRef = useRef(sort);
  const reload = useRecoilValue(mainListReloadState);
  const reloadRef = useRef(reload);
  const latestFetchRef = useRef(0);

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
    // A newer fetch (another sort order, a reload) replaces this one: its reply no longer counts.
    const fetchId = ++latestFetchRef.current;
    const isLatest = () => fetchId === latestFetchRef.current;
    try {
      setIsLoadingMore(!!cursor || isLoadingMore);
      setIsFetching(!cursor && !isLoadingMore);

      let pageInfo: IPageInfo;
      let data: IThread[];
      if (groupsApi === 'on') {
        const page = await loadMainPage(!!cursor, BATCH_SIZE);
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

      if (!isLatest()) return;
      setError(undefined);

      // Prevent duplicate threads
      setThreadHistory((prev) => ({
        ...prev,
        pageInfo,
        threads: uniqBy(
          cursor ? (prev?.threads || []).concat(data) : data,
          'id'
        )
      }));
    } catch (err) {
      if (!isLatest()) return;
      setError(err instanceof Error ? err.message : 'Unknown error occurred');
    } finally {
      if (isLatest()) {
        setShouldLoadMore(false);
        setIsLoadingMore(false);
        setIsFetching(false);
      }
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

  // A deleted group's chats are back in the main list
  useEffect(() => {
    if (reloadRef.current === reload) return;
    reloadRef.current = reload;
    fetchThreads(undefined, true);
  }, [reload]);

  // Moving chats out can leave a list too short to scroll, so scrolling can't load the rest
  useEffect(() => {
    const el = scrollRef.current;
    if (
      groupsApi === 'on' &&
      !isFetching &&
      !isLoadingMore &&
      !error &&
      threadHistory?.pageInfo?.hasNextPage &&
      el &&
      el.scrollHeight <= el.clientHeight
    ) {
      setShouldLoadMore(true);
    }
  }, [groupsApi, isFetching, isLoadingMore, error, threadHistory]);

  // Handle infinite scroll
  useEffect(() => {
    if (threadHistory?.pageInfo) {
      const { hasNextPage, endCursor } = threadHistory.pageInfo;

      if (
        shouldLoadMore &&
        !isFetching &&
        !isLoadingMore &&
        hasNextPage &&
        endCursor
      ) {
        fetchThreads(endCursor);
      }
    }
  }, [shouldLoadMore, isFetching, isLoadingMore, threadHistory]);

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
