import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ChainlitAPI } from '@chainlit/react-client';

import {
  ALL_CHATS_SECTION,
  GroupThreads,
  SidebarThread,
  chatGroupsApi,
  patchThreadInGroups,
  removeThreadFromGroups,
  sectionsFor,
  sortThreads,
  toSidebarThread
} from './chatOrganization';

const NOW = new Date(2026, 11, 21, 15, 0, 0);

function thread(
  id: string,
  createdAt: Date,
  extra: Partial<SidebarThread> = {}
): SidebarThread {
  return {
    id,
    name: id,
    createdAt: createdAt.toISOString(),
    metadata: {},
    steps: [],
    ...extra
  };
}

const daysAgo = (n: number, hour = 10) =>
  new Date(2026, 11, 21 - n, hour, 0, 0);

describe('sortThreads', () => {
  it('orders by last activity, falling back to creation', () => {
    const old = thread('old', daysAgo(40), {
      lastActivityAt: daysAgo(0).toISOString()
    });
    const recent = thread('recent', daysAgo(1));
    expect(sortThreads([recent, old], 'activity').map((t) => t.id)).toEqual([
      'old',
      'recent'
    ]);
    expect(sortThreads([old, recent], 'created').map((t) => t.id)).toEqual([
      'recent',
      'old'
    ]);
  });

  it('orders names case-insensitively, numerically, untitled last', () => {
    const items = [
      thread('a', NOW, { name: 'case 10' }),
      thread('b', NOW, { name: undefined }),
      thread('c', NOW, { name: 'Case 2' }),
      thread('d', NOW, { name: 'apple' })
    ];
    expect(sortThreads(items, 'name').map((t) => t.id)).toEqual([
      'd',
      'c',
      'a',
      'b'
    ]);
  });
});

describe('sectionsFor', () => {
  it('dates sections by the chosen sort', () => {
    const bumped = thread('bumped', daysAgo(45), {
      lastActivityAt: NOW.toISOString()
    });
    const items = [bumped, thread('y', daysAgo(1)), thread('w', daysAgo(5))];

    const byActivity = sectionsFor(items, 'activity', NOW, 'en-US');
    expect(byActivity['Today'].map((t) => t.id)).toEqual(['bumped']);
    expect(byActivity['Yesterday'].map((t) => t.id)).toEqual(['y']);
    expect(byActivity['Previous 7 days'].map((t) => t.id)).toEqual(['w']);

    const byCreated = sectionsFor(items, 'created', NOW, 'en-US');
    expect(byCreated['Today']).toBeUndefined();
    expect(byCreated['November 2026'].map((t) => t.id)).toEqual(['bumped']);
  });

  it('puts every chat in one section when sorting by name', () => {
    const items = [thread('b', NOW), thread('a', daysAgo(90))];
    const sections = sectionsFor(items, 'name', NOW);
    expect(Object.keys(sections)).toEqual([ALL_CHATS_SECTION]);
    expect(sections[ALL_CHATS_SECTION].map((t) => t.id)).toEqual(['a', 'b']);
    expect(sectionsFor([], 'name', NOW)).toEqual({});
  });
});

describe('group list updates', () => {
  const groups: Record<string, GroupThreads> = {
    g1: { threads: [thread('t1', NOW)], nextCursor: null, loading: false },
    g2: { threads: [thread('t2', NOW)], nextCursor: 20, loading: false }
  };

  it('patches only the group holding the chat', () => {
    const next = patchThreadInGroups(groups, 't2', { name: 'Renamed' });
    expect(next.g1).toBe(groups.g1);
    expect(next.g2.threads[0].name).toBe('Renamed');
    expect(next.g2.nextCursor).toBe(20);
    expect(patchThreadInGroups(groups, 'missing', { name: 'x' })).toBe(groups);
  });

  it('removes a chat from whichever group holds it', () => {
    const next = removeThreadFromGroups(groups, 't1');
    expect(next.g1.threads).toEqual([]);
    expect(next.g2).toBe(groups.g2);
    expect(removeThreadFromGroups(groups, 'missing')).toBe(groups);
  });
});

describe('chatGroupsApi', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const api = {
    buildEndpoint: (path: string) => `https://merlin.test${path}`,
    get: vi.fn()
  } as unknown as ChainlitAPI;

  it('reports groups as unavailable on a server without the API, without throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }))
    );
    await expect(chatGroupsApi.listGroups(api)).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(chatGroupsApi.listGroups(api)).resolves.toBeNull();
  });

  it('reads groups and thread pages from the envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ data: { groups: [{ id: 'g1', name: 'Smith' }] } })
          )
        )
    );
    await expect(chatGroupsApi.listGroups(api)).resolves.toEqual([
      { id: 'g1', name: 'Smith' }
    ]);

    (api.get as ReturnType<typeof vi.fn>).mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            threads: [{ id: 't1', createdAt: '2026-12-01T00:00:00Z' }],
            next_cursor: 35
          }
        })
      )
    );
    const page = await chatGroupsApi.listThreads(api, {
      sort: 'name',
      group: 'ungrouped',
      cursor: 0,
      limit: 35
    });
    expect(api.get).toHaveBeenCalledWith(
      '/chat-groups/threads?sort=name&group=ungrouped&cursor=0&limit=35'
    );
    expect(page.nextCursor).toBe(35);
    expect(page.threads[0]).toEqual(
      toSidebarThread({ id: 't1', createdAt: '2026-12-01T00:00:00Z' })
    );
    expect(page.threads[0].lastActivityAt).toBe('2026-12-01T00:00:00Z');
  });
});
