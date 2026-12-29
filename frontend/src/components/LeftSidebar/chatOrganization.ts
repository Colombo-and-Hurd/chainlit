// Merlin (AST-585): sort the sidebar's chats and organize them into groups.
// The server side is Merlin's /chat-groups API; a chat's group is metadata.group_id.
import { AtomEffect, atom } from 'recoil';

import type {
  ChainlitAPI,
  IThread,
  ThreadHistory
} from '@chainlit/react-client';

export type ChatSort = 'activity' | 'created' | 'name';
export const CHAT_SORTS: ChatSort[] = ['activity', 'created', 'name'];
export const UNGROUPED = 'ungrouped';
export const ALL_CHATS_SECTION = 'All chats';
export const GROUP_PAGE_SIZE = 20;

export interface ChatGroup {
  id: string;
  name: string;
  createdAt?: string;
}

export interface SidebarThread extends IThread {
  lastActivityAt?: string;
}

export interface GroupThreads {
  threads: SidebarThread[];
  nextCursor: number | null;
  loading: boolean;
  error?: boolean; // the last load failed; the group offers a retry
  requestId?: number; // the load in progress; a reply for any other load is ignored
}

interface ThreadSummary {
  id: string;
  name?: string;
  createdAt: string;
  lastActivityAt?: string;
  metadata?: Record<string, any>;
}

export interface ThreadPage {
  threads: SidebarThread[];
  nextCursor: number | null;
}

const storedEffect =
  <T>(key: string, isValid: (value: unknown) => boolean): AtomEffect<T> =>
  ({ setSelf, onSet }) => {
    try {
      const saved = localStorage.getItem(key);
      if (saved != null) {
        const parsed = JSON.parse(saved);
        if (isValid(parsed)) setSelf(parsed);
      }
    } catch {
      // A bad stored value just falls back to the default.
    }
    onSet((value) => {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Storage can be full or blocked; the choice then lasts for this visit only.
      }
    });
  };

export const chatSortState = atom<ChatSort>({
  key: 'MerlinChatSort',
  default: 'activity',
  effects: [
    storedEffect<ChatSort>('merlin.chatSort', (v) =>
      CHAT_SORTS.includes(v as ChatSort)
    )
  ]
});

// Groups start collapsed, so that only the ones the user opened are loaded.
export const openGroupsState = atom<string[]>({
  key: 'MerlinOpenChatGroups',
  default: [],
  effects: [
    storedEffect<string[]>('merlin.openChatGroups', (v) => Array.isArray(v))
  ]
});

// Raised to make the main list reload from the server.
export const mainListReloadState = atom<number>({
  key: 'MerlinMainListReload',
  default: 0
});

// undefined until the groups have loaded.
export const chatGroupsState = atom<ChatGroup[] | undefined>({
  key: 'MerlinChatGroups',
  default: undefined
});

// The loaded chats of each group, by group id; a group is absent until it is first opened.
export const groupThreadsState = atom<Record<string, GroupThreads>>({
  key: 'MerlinChatGroupThreads',
  default: {}
});

// Chats the user deleted in this visit. The server lists a chat until its delete is done, which can take
// a long time, so these stay out of sight from the click on. A chat leaves the list if its delete fails.
export const deletedThreadsState = atom<string[]>({
  key: 'MerlinDeletedThreads',
  default: []
});

// The group dialog: create (optionally moving a chat into the new group) or rename.
export type GroupDialog =
  | { mode: 'create'; moveThreadId?: string }
  | { mode: 'rename'; group: ChatGroup }
  | { mode: 'delete'; group: ChatGroup };

export const groupDialogState = atom<GroupDialog | undefined>({
  key: 'MerlinChatGroupDialog',
  default: undefined
});

interface PendingMoves {
  savedGroupId: string | null;
  count: number;
  tail: Promise<void>;
}

// Chats move on screen before the server has saved the move, and list pages are offsets into lists
// that a move changes. This keeps the two consistent: a list request waits for unsaved moves, and is
// sent again if a list changed while it was on its way.
export class ListSync {
  private version = 0;
  private moves = new Map<string, PendingMoves>();

  listsChanged() {
    this.version++;
  }

  async settled(): Promise<void> {
    while (this.moves.size) {
      await Promise.all([...this.moves.values()].map((m) => m.tail));
    }
  }

  async load<T>(request: () => Promise<T>): Promise<T> {
    for (;;) {
      await this.settled();
      const version = this.version;
      const page = await request();
      if (version === this.version) return page;
    }
  }

  // Moves of one chat are sent in order. `undo` gets the group the server still has, and is only
  // called when no later move of that chat is waiting.
  async move(
    threadId: string,
    from: string | null,
    to: string | null,
    send: () => Promise<void>,
    undo: (savedGroupId: string | null) => void
  ): Promise<void> {
    const pending = this.moves.get(threadId) ?? {
      savedGroupId: from,
      count: 0,
      tail: Promise.resolve()
    };
    this.moves.set(threadId, pending);
    pending.count++;
    this.listsChanged();
    const run = pending.tail.then(async () => {
      try {
        await send();
        pending.savedGroupId = to;
      } catch (error) {
        if (pending.count === 1) undo(pending.savedGroupId);
        throw error;
      } finally {
        pending.count--;
        if (!pending.count) this.moves.delete(threadId);
        this.listsChanged();
      }
    });
    pending.tail = run.catch(() => undefined);
    await run;
  }
}

export const listSync = new ListSync();

async function readData<T>(res: Response): Promise<T> {
  const body = await res.json();
  return body.data as T;
}

export function toSidebarThread(summary: ThreadSummary): SidebarThread {
  return {
    id: summary.id,
    name: summary.name,
    createdAt: summary.createdAt,
    lastActivityAt: summary.lastActivityAt || summary.createdAt,
    metadata: summary.metadata || {},
    steps: []
  };
}

export const chatGroupsApi = {
  // Also the check for whether the server offers chat groups at all, so it bypasses the API
  // client: a server without them must not raise the client's error toast. Null when unavailable.
  async listGroups(api: ChainlitAPI): Promise<ChatGroup[] | null> {
    try {
      const res = await fetch(api.buildEndpoint('/chat-groups'), {
        credentials: 'include'
      });
      if (!res.ok) return null;
      const data = await readData<{ groups?: ChatGroup[] }>(res);
      return Array.isArray(data?.groups) ? data.groups : null;
    } catch {
      return null;
    }
  },

  async createGroup(api: ChainlitAPI, name: string): Promise<ChatGroup> {
    const data = await readData<{ group: ChatGroup }>(
      await api.post('/chat-groups', { name })
    );
    return data.group;
  },

  async renameGroup(
    api: ChainlitAPI,
    groupId: string,
    name: string
  ): Promise<ChatGroup> {
    const data = await readData<{ group: ChatGroup }>(
      await api.patch(`/chat-groups/${encodeURIComponent(groupId)}`, { name })
    );
    return data.group;
  },

  async deleteGroup(api: ChainlitAPI, groupId: string): Promise<void> {
    await api.delete(`/chat-groups/${encodeURIComponent(groupId)}`, {});
  },

  async listThreads(
    api: ChainlitAPI,
    options: { sort: ChatSort; group: string; cursor?: number; limit: number }
  ): Promise<ThreadPage> {
    const params = new URLSearchParams({
      sort: options.sort,
      group: options.group,
      cursor: String(options.cursor || 0),
      limit: String(options.limit)
    });
    const data = await readData<{
      threads: ThreadSummary[];
      next_cursor: number | null;
    }>(await api.get(`/chat-groups/threads?${params.toString()}`));
    return {
      threads: data.threads.map(toSidebarThread),
      nextCursor: data.next_cursor
    };
  },

  async moveThread(
    api: ChainlitAPI,
    threadId: string,
    groupId: string | null
  ): Promise<void> {
    await api.put(`/chat-groups/threads/${encodeURIComponent(threadId)}`, {
      group_id: groupId
    });
  }
};

export function groupIdOf(thread: IThread): string | null {
  return thread.metadata?.group_id || null;
}

function sortDate(thread: SidebarThread, sort: ChatSort): number {
  const value =
    sort === 'activity'
      ? thread.lastActivityAt || thread.createdAt
      : thread.createdAt;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function compareNames(a: SidebarThread, b: SidebarThread): number {
  const aName = (a.name || '').trim();
  const bName = (b.name || '').trim();
  if (!aName || !bName) return aName ? -1 : bName ? 1 : 0; // untitled last
  return aName.localeCompare(bName, undefined, {
    sensitivity: 'base',
    numeric: true
  });
}

export function sortThreads<T extends SidebarThread>(
  threads: T[],
  sort: ChatSort
): T[] {
  const sorted = [...threads];
  if (sort === 'name') {
    sorted.sort(compareNames);
  } else {
    sorted.sort((a, b) => sortDate(b, sort) - sortDate(a, sort));
  }
  return sorted;
}

// The dated sections of the main list (Today, Yesterday, ...), dated by the chosen sort;
// sorting by name gives one section, ALL_CHATS_SECTION. Keys match the sidebar's existing labels.
export function sectionsFor(
  threads: SidebarThread[],
  sort: ChatSort,
  now: Date = new Date(),
  locale: string = navigator.language
): Record<string, SidebarThread[]> {
  const sorted = sortThreads(threads, sort);
  if (sort === 'name') {
    return sorted.length ? { [ALL_CHATS_SECTION]: sorted } : {};
  }
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const sections: Record<string, SidebarThread[]> = {};
  for (const thread of sorted) {
    const day = new Date(sortDate(thread, sort));
    day.setHours(0, 0, 0, 0);
    const daysAgo = Math.floor((today.getTime() - day.getTime()) / 86400000);
    let key: string;
    if (daysAgo <= 0) key = 'Today';
    else if (daysAgo === 1) key = 'Yesterday';
    else if (daysAgo <= 7) key = 'Previous 7 days';
    else if (daysAgo <= 30) key = 'Previous 30 days';
    else key = day.toLocaleString(locale, { month: 'long', year: 'numeric' });
    (sections[key] ??= []).push(thread);
  }
  return sections;
}

export function sectionsWithout<T extends IThread>(
  sections: Record<string, T[]> | undefined,
  threadIds: string[]
): Record<string, T[]> | undefined {
  if (!sections || !threadIds.length) return sections;
  return Object.fromEntries(
    Object.entries(sections)
      .map(([key, threads]): [string, T[]] => [
        key,
        threads.filter((t) => !threadIds.includes(t.id))
      ])
      .filter(([, threads]) => threads.length)
  );
}

export function patchThreadIn<T extends SidebarThread>(
  threads: T[] | undefined,
  threadId: string,
  patch: Partial<SidebarThread>
): T[] | undefined {
  if (!threads?.some((t) => t.id === threadId)) return threads;
  return threads.map((t) => (t.id === threadId ? { ...t, ...patch } : t));
}

export function patchThreadInGroups(
  groups: Record<string, GroupThreads>,
  threadId: string,
  patch: Partial<SidebarThread>
): Record<string, GroupThreads> {
  let changed = false;
  const next: Record<string, GroupThreads> = {};
  for (const [id, entry] of Object.entries(groups)) {
    const threads = patchThreadIn(entry.threads, threadId, patch)!;
    changed ||= threads !== entry.threads;
    next[id] = threads === entry.threads ? entry : { ...entry, threads };
  }
  return changed ? next : groups;
}

// Take a chat out of the main list. With `offsetCursor`, the next page starts one chat earlier,
// because every chat after the removed one moved up.
export function removeThreadFromHistory(
  history: ThreadHistory | undefined,
  threadId: string,
  offsetCursor: boolean
): ThreadHistory | undefined {
  if (!history?.threads?.some((t) => t.id === threadId)) return history;
  const { pageInfo } = history;
  return {
    ...history,
    threads: history.threads.filter((t) => t.id !== threadId),
    pageInfo:
      offsetCursor && pageInfo?.endCursor
        ? {
            ...pageInfo,
            endCursor: String(Math.max(0, Number(pageInfo.endCursor) - 1))
          }
        : pageInfo
  };
}

export function removeThreadFromGroups(
  groups: Record<string, GroupThreads>,
  threadId: string
): Record<string, GroupThreads> {
  let changed = false;
  const next: Record<string, GroupThreads> = {};
  for (const [id, entry] of Object.entries(groups)) {
    if (entry.threads.some((t) => t.id === threadId)) {
      changed = true;
      next[id] = {
        ...entry,
        threads: entry.threads.filter((t) => t.id !== threadId),
        nextCursor:
          entry.nextCursor == null ? null : Math.max(0, entry.nextCursor - 1)
      };
    } else {
      next[id] = entry;
    }
  }
  return changed ? next : groups;
}
