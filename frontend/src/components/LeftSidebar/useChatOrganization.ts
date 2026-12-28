// Merlin (AST-585): actions that keep the main chat list and the group sections in step.
import { uniqBy } from 'lodash';
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecoilCallback } from 'recoil';
import { toast } from 'sonner';

import { ChainlitContext, threadHistoryState } from '@chainlit/react-client';

import {
  ChatGroup,
  GROUP_PAGE_SIZE,
  GroupThreads,
  SidebarThread,
  UNGROUPED,
  chatGroupsApi,
  chatGroupsState,
  chatSortState,
  groupIdOf,
  groupThreadsState,
  listSync,
  mainListReloadState,
  openGroupsState,
  patchThreadIn,
  patchThreadInGroups,
  removeThreadFromGroups,
  removeThreadFromHistory
} from './chatOrganization';

let lastRequestId = 0;

export function useChatOrganization() {
  const apiClient = useContext(ChainlitContext);
  const { t } = useTranslation();

  // The current state, also from inside a callback that has been waiting on the server.
  const read = useRecoilCallback(
    ({ snapshot }) =>
      () => ({
        sort: snapshot.getLoadable(chatSortState).getValue(),
        groups: snapshot.getLoadable(chatGroupsState).getValue(),
        groupThreads: snapshot.getLoadable(groupThreadsState).getValue(),
        history: snapshot.getLoadable(threadHistoryState).getValue()
      }),
    []
  );

  const loadGroupThreads = useRecoilCallback(
    ({ set }) =>
      async (groupId: string, more = false) => {
        if (read().groupThreads[groupId]?.loading) return;
        const requestId = ++lastRequestId;
        set(groupThreadsState, (prev) => ({
          ...prev,
          [groupId]: {
            threads: more ? prev[groupId]?.threads || [] : [],
            nextCursor: prev[groupId]?.nextCursor ?? null,
            loading: true,
            requestId
          }
        }));
        // The entry is gone or has another request when the sort changed or the group was deleted.
        const finish = (update: (entry: GroupThreads) => GroupThreads) =>
          set(groupThreadsState, (prev) =>
            prev[groupId]?.requestId === requestId
              ? { ...prev, [groupId]: update(prev[groupId]) }
              : prev
          );
        try {
          const page = await listSync.load(() => {
            const { sort, groupThreads } = read();
            return chatGroupsApi.listThreads(apiClient, {
              sort,
              group: groupId,
              cursor: more ? (groupThreads[groupId]?.nextCursor ?? 0) : 0,
              limit: GROUP_PAGE_SIZE
            });
          });
          finish((entry) => ({
            threads: uniqBy([...entry.threads, ...page.threads], 'id'),
            nextCursor: page.nextCursor,
            loading: false
          }));
        } catch {
          // The API client already reported the error. The entry stays, so nothing reloads by itself.
          finish((entry) => ({
            threads: entry.threads,
            nextCursor: entry.nextCursor,
            loading: false,
            error: true
          }));
        }
      },
    [apiClient, read]
  );

  // One page of the main list; the next one starts where the loaded chats end.
  const loadMainPage = (more: boolean, limit: number) =>
    listSync.load(() => {
      const { sort, history } = read();
      return chatGroupsApi.listThreads(apiClient, {
        sort,
        group: UNGROUPED,
        cursor: more ? Number(history?.pageInfo?.endCursor || 0) : 0,
        limit
      });
    });

  // Rename or bump a chat wherever it is shown.
  const patchThread = useRecoilCallback(
    ({ set }) =>
      (threadId: string, patch: Partial<SidebarThread>) => {
        set(threadHistoryState, (prev) => ({
          ...prev,
          threads: patchThreadIn(prev?.threads, threadId, patch)
        }));
        set(groupThreadsState, (prev) =>
          patchThreadInGroups(prev, threadId, patch)
        );
      },
    []
  );

  const removeThread = useRecoilCallback(
    ({ set }) =>
      (threadId: string) => {
        const offsetCursor = Boolean(read().groups);
        listSync.listsChanged();
        set(threadHistoryState, (prev) =>
          removeThreadFromHistory(prev, threadId, offsetCursor)
        );
        set(groupThreadsState, (prev) =>
          removeThreadFromGroups(prev, threadId)
        );
      },
    [read]
  );

  // Show a chat in a group, or in the main list. Cursors only ever move back: a page that overlaps
  // the loaded chats is harmless, one that starts too late skips chats.
  const placeThread = useRecoilCallback(
    ({ set }) =>
      (thread: SidebarThread, groupId: string | null) => {
        const { history, groupThreads } = read();
        const current: SidebarThread =
          [
            ...(history?.threads || []),
            ...Object.values(groupThreads).flatMap((entry) => entry.threads)
          ].find((t) => t.id === thread.id) || thread;
        const moved: SidebarThread = {
          ...current,
          metadata: { ...(current.metadata || {}), group_id: groupId }
        };
        set(threadHistoryState, (prev) => {
          const rest = removeThreadFromHistory(prev, thread.id, true);
          if (groupId || !rest?.threads) return rest;
          return { ...rest, threads: [moved, ...rest.threads] };
        });
        set(groupThreadsState, (prev) => {
          const next = removeThreadFromGroups(prev, thread.id);
          const target = groupId ? next[groupId] : undefined;
          if (!groupId || !target) return next;
          return {
            ...next,
            [groupId]: { ...target, threads: [moved, ...target.threads] }
          };
        });
      },
    [read]
  );

  // The chat moves on screen at once, and goes back if the server refuses.
  const moveThread = async (thread: SidebarThread, groupId: string | null) => {
    const from = groupIdOf(thread);
    if (from === groupId) return;
    placeThread(thread, groupId);
    await listSync.move(
      thread.id,
      from,
      groupId,
      () => chatGroupsApi.moveThread(apiClient, thread.id, groupId),
      (savedGroupId) => placeThread(thread, savedGroupId)
    );
    const name = read().groups?.find((g) => g.id === groupId)?.name;
    toast.success(
      groupId
        ? t('threadHistory.groups.moved', {
            defaultValue: 'Moved to {{name}}',
            name
          })
        : t('threadHistory.groups.removed', 'Removed from group')
    );
  };

  const createGroup = useRecoilCallback(
    ({ set }) =>
      async (name: string): Promise<ChatGroup> => {
        const group = await chatGroupsApi.createGroup(apiClient, name);
        set(chatGroupsState, (prev) => [...(prev || []), group]);
        set(groupThreadsState, (prev) => ({
          ...prev,
          [group.id]: { threads: [], nextCursor: null, loading: false }
        }));
        set(openGroupsState, (prev) => [...prev, group.id]);
        return group;
      },
    [apiClient]
  );

  const renameGroup = useRecoilCallback(
    ({ set }) =>
      async (groupId: string, name: string) => {
        const group = await chatGroupsApi.renameGroup(apiClient, groupId, name);
        set(chatGroupsState, (prev) =>
          prev?.map((g) => (g.id === groupId ? { ...g, name: group.name } : g))
        );
      },
    [apiClient]
  );

  const deleteGroup = useRecoilCallback(
    ({ set }) =>
      async (group: ChatGroup) => {
        await listSync.settled();
        await chatGroupsApi.deleteGroup(apiClient, group.id);
        listSync.listsChanged();
        set(chatGroupsState, (prev) => prev?.filter((g) => g.id !== group.id));
        set(groupThreadsState, (prev) => {
          const next = { ...prev };
          delete next[group.id];
          return next;
        });
        set(openGroupsState, (prev) => prev.filter((id) => id !== group.id));
        // Not every chat of the group was loaded here, so the main list comes from the server.
        set(mainListReloadState, (prev) => prev + 1);
        toast.success(
          t('threadHistory.groups.deleted', {
            defaultValue: 'Deleted {{name}}; its chats are back in your list',
            name: group.name
          })
        );
      },
    [apiClient, t]
  );

  const loadGroups = useRecoilCallback(
    ({ set }) =>
      async () => {
        const groups = await chatGroupsApi.listGroups(apiClient);
        if (groups) set(chatGroupsState, groups);
        return Boolean(groups);
      },
    [apiClient]
  );

  const resetGroupThreads = useRecoilCallback(
    ({ set }) =>
      () =>
        set(groupThreadsState, {}),
    []
  );

  return {
    loadGroups,
    loadGroupThreads,
    loadMainPage,
    resetGroupThreads,
    patchThread,
    removeThread,
    moveThread,
    createGroup,
    renameGroup,
    deleteGroup
  };
}
