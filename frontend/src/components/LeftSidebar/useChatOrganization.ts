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
  SidebarThread,
  chatGroupsApi,
  chatGroupsState,
  chatSortState,
  groupIdOf,
  groupThreadsState,
  patchThreadIn,
  patchThreadInGroups,
  removeThreadFromGroups
} from './chatOrganization';

export function useChatOrganization() {
  const apiClient = useContext(ChainlitContext);
  const { t } = useTranslation();

  const loadGroupThreads = useRecoilCallback(
    ({ snapshot, set }) =>
      async (groupId: string, more = false) => {
        const sort = await snapshot.getPromise(chatSortState);
        const existing = (await snapshot.getPromise(groupThreadsState))[
          groupId
        ];
        if (existing?.loading) return;
        const cursor = more ? (existing?.nextCursor ?? 0) : 0;
        set(groupThreadsState, (prev) => ({
          ...prev,
          [groupId]: {
            threads: more ? existing?.threads || [] : [],
            nextCursor: existing?.nextCursor ?? null,
            loading: true
          }
        }));
        try {
          const page = await chatGroupsApi.listThreads(apiClient, {
            sort,
            group: groupId,
            cursor,
            limit: GROUP_PAGE_SIZE
          });
          set(groupThreadsState, (prev) => ({
            ...prev,
            [groupId]: {
              threads: uniqBy(
                (more ? prev[groupId]?.threads || [] : []).concat(page.threads),
                'id'
              ),
              nextCursor: page.nextCursor,
              loading: false
            }
          }));
        } catch {
          // The API client already reported the error; leave the group closed-and-retryable.
          set(groupThreadsState, (prev) => {
            const next = { ...prev };
            delete next[groupId];
            return next;
          });
        }
      },
    [apiClient]
  );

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
        set(threadHistoryState, (prev) => ({
          ...prev,
          threads: prev?.threads?.filter((t) => t.id !== threadId)
        }));
        set(groupThreadsState, (prev) =>
          removeThreadFromGroups(prev, threadId)
        );
      },
    []
  );

  const placeThread = useRecoilCallback(
    ({ set }) =>
      (thread: SidebarThread, groupId: string | null) => {
        const moved: SidebarThread = {
          ...thread,
          metadata: { ...(thread.metadata || {}), group_id: groupId }
        };
        set(threadHistoryState, (prev) => {
          const rest = (prev?.threads || []).filter((t) => t.id !== thread.id);
          return { ...prev, threads: groupId ? rest : [moved, ...rest] };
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
    []
  );

  const moveThread = useRecoilCallback(
    ({ snapshot }) =>
      async (thread: SidebarThread, groupId: string | null) => {
        if (groupIdOf(thread) === groupId) return;
        await chatGroupsApi.moveThread(apiClient, thread.id, groupId);
        placeThread(thread, groupId);
        const groups = (await snapshot.getPromise(chatGroupsState)) || [];
        const name = groups.find((g) => g.id === groupId)?.name;
        toast.success(
          groupId
            ? t('threadHistory.groups.moved', {
                defaultValue: 'Moved to {{name}}',
                name
              })
            : t('threadHistory.groups.removed', 'Removed from group')
        );
      },
    [apiClient, placeThread, t]
  );

  const createGroup = useRecoilCallback(
    ({ set }) =>
      async (name: string): Promise<ChatGroup> => {
        const group = await chatGroupsApi.createGroup(apiClient, name);
        set(chatGroupsState, (prev) => [...(prev || []), group]);
        set(groupThreadsState, (prev) => ({
          ...prev,
          [group.id]: { threads: [], nextCursor: null, loading: false }
        }));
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
    ({ snapshot, set }) =>
      async (group: ChatGroup) => {
        await chatGroupsApi.deleteGroup(apiClient, group.id);
        const loaded =
          (await snapshot.getPromise(groupThreadsState))[group.id]?.threads ||
          [];
        set(chatGroupsState, (prev) => prev?.filter((g) => g.id !== group.id));
        set(groupThreadsState, (prev) => {
          const next = { ...prev };
          delete next[group.id];
          return next;
        });
        set(threadHistoryState, (prev) => ({
          ...prev,
          threads: uniqBy(
            [
              ...loaded.map(
                (t): SidebarThread => ({
                  ...t,
                  metadata: { ...(t.metadata || {}), group_id: null }
                })
              ),
              ...(prev?.threads || [])
            ],
            'id'
          )
        }));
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
    resetGroupThreads,
    patchThread,
    removeThread,
    moveThread,
    createGroup,
    renameGroup,
    deleteGroup
  };
}
