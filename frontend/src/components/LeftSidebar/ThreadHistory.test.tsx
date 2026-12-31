// Merlin (AST-585): the sidebar against a fake /chat-groups server that pages by offset, like the real one.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChainlitContext } from '@chainlit/react-client';

import { SidebarProvider } from '@/components/ui/sidebar';

import { ThreadHistory } from './ThreadHistory';
import {
  ChatSort,
  SidebarThread,
  chatSortState,
  groupDialogState
} from './chatOrganization';
import { useChatOrganization } from './useChatOrganization';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), promise: vi.fn() }
}));
// The real hook goes through SWR, which resolves its own copy of React under vitest.
vi.mock('@chainlit/react-client', async (original) => ({
  ...(await original<typeof import('@chainlit/react-client')>()),
  useConfig: () => ({ config: undefined })
}));
vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { exists: () => true },
    t: (key: string, options?: any) => {
      const text =
        typeof options === 'string' ? options : options?.defaultValue || key;
      return text.replace('{{name}}', options?.name ?? '');
    }
  })
}));

interface Chat {
  id: string;
  group: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

class FakeServer {
  chats: Chat[] = [];
  groups: { id: string; name: string }[] = [];
  listRequests: { sort: string; group: string; cursor: number }[] = [];
  failLists = false;
  failMoves = false;
  // Holds a request until the returned promise resolves; its answer is computed after that.
  hold?: (kind: 'list' | 'move', detail: any) => Promise<void> | undefined;
  // Holds a list reply that was already computed.
  holdReply?: (detail: any) => Promise<void> | undefined;

  constructor(count: number, groups: string[] = []) {
    this.chats = Array.from({ length: count }, (_, i) => ({
      id: `c${pad(i)}`,
      group: null
    }));
    this.groups = groups.map((name) => ({ id: name.toLowerCase(), name }));
  }

  private reply = (data: any) => new Response(JSON.stringify({ data }));

  buildEndpoint = (path: string) => `https://merlin.test${path}`;

  get = async (path: string) => {
    const url = new URL(this.buildEndpoint(path));
    if (url.pathname !== '/chat-groups/threads') return this.reply({});
    const detail = {
      sort: url.searchParams.get('sort')!,
      group: url.searchParams.get('group')!,
      cursor: Number(url.searchParams.get('cursor'))
    };
    const limit = Number(url.searchParams.get('limit'));
    this.listRequests.push(detail);
    await this.hold?.('list', detail);
    if (this.failLists) throw new Error('list failed');
    const rows = this.chats.filter((c) =>
      detail.group === 'ungrouped' ? !c.group : c.group === detail.group
    );
    if (detail.sort === 'name') rows.reverse(); // names run against the dates
    const page = rows.slice(detail.cursor, detail.cursor + limit);
    const reply = this.reply({
      threads: page.map((c) => ({
        id: c.id,
        name: `Chat ${c.id}`,
        createdAt: new Date(
          Date.UTC(2026, 0, 31) - Number(c.id.slice(1)) * 60000
        ).toISOString(),
        metadata: { group_id: c.group }
      })),
      next_cursor:
        detail.cursor + limit < rows.length ? detail.cursor + limit : null
    });
    await this.holdReply?.(detail);
    return reply;
  };

  put = async (path: string, body: { group_id: string | null }) => {
    const id = path.split('/').pop()!;
    await this.hold?.('move', { id, ...body });
    if (this.failMoves) throw new Error('move failed');
    this.chats.find((c) => c.id === id)!.group = body.group_id;
    return this.reply({});
  };

  post = async (_path: string, body: { name: string }) => {
    if (this.groups.some((g) => g.name === body.name))
      throw new Error('name taken');
    const group = { id: body.name.toLowerCase(), name: body.name };
    this.groups.push(group);
    return this.reply({ group });
  };

  delete = async (path: string) => {
    const id = path.split('/').pop()!;
    this.groups = this.groups.filter((g) => g.id !== id);
    this.chats.forEach((c) => {
      if (c.group === id) c.group = null;
    });
    return this.reply({});
  };
}

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
};

let actions: ReturnType<typeof useChatOrganization>;
let setSort: (sort: ChatSort) => void;
let setDialog: (dialog: any) => void;

function Controls() {
  actions = useChatOrganization();
  setSort = useSetRecoilState(chatSortState);
  setDialog = useSetRecoilState(groupDialogState);
  return null;
}

function show(server: FakeServer) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { groups: server.groups } }))
    )
  );
  render(
    <ChainlitContext.Provider value={server as any}>
      <RecoilRoot>
        <MemoryRouter>
          <SidebarProvider>
            <Controls />
            <ThreadHistory />
          </SidebarProvider>
        </MemoryRouter>
      </RecoilRoot>
    </ChainlitContext.Provider>
  );
}

const idsIn = (root: ParentNode) =>
  [...root.querySelectorAll('[id^="thread-c"]')].map((el) =>
    el.id.replace('thread-', '')
  );
const groupEl = (id: string) => document.getElementById(`chat-group-${id}`)!;
const mainIds = () =>
  idsIn(document).filter(
    (id) => !document.getElementById(`thread-${id}`)!.closest('#chat-groups')
  );
const chat = (id: string, group: string | null = null): SidebarThread => ({
  id,
  name: `Chat ${id}`,
  createdAt: '2026-01-01T00:00:00Z',
  steps: [],
  metadata: { group_id: group }
});
const pause = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const move = (id: string, to: string | null, from: string | null = null) =>
  act(() => actions.moveThread(chat(id, from), to).catch(() => undefined));
const openGroup = (name: string) => fireEvent.click(screen.getByText(name));

let contentHeight = 1000;
const scrollToEnd = () => {
  const el = document.querySelector('[data-sidebar="content"]')!;
  el.scrollTop = contentHeight;
  fireEvent.scroll(el);
};

beforeEach(() => {
  localStorage.clear();
  contentHeight = 1000;
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }));
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
    () => contentHeight
  );
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('loading groups', () => {
  it('loads no group until it is opened, also after a sort change', async () => {
    const server = new FakeServer(
      3,
      Array.from({ length: 50 }, (_, i) => `G${i}`)
    );
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    act(() => setSort('name'));
    await waitFor(() => expect(server.listRequests).toHaveLength(2));
    expect(server.listRequests.every((r) => r.group === 'ungrouped')).toBe(
      true
    );
    openGroup('G7');
    await waitFor(() => expect(server.listRequests).toHaveLength(3));
    expect(server.listRequests[2].group).toBe('g7');
  });

  it('asks once when a group fails to load, then again on Retry', async () => {
    const server = new FakeServer(3, ['Smith']);
    server.chats[0].group = 'smith';
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(2));
    server.failLists = true;
    openGroup('Smith');
    const retry = await screen.findByText('Retry');
    await pause(100);
    expect(server.listRequests.filter((r) => r.group === 'smith')).toHaveLength(
      1
    );
    server.failLists = false;
    fireEvent.click(retry);
    await waitFor(() => expect(idsIn(groupEl('smith'))).toEqual(['c00']));
    expect(screen.queryByText('Retry')).toBeNull();
  });
});

describe('moving chats', () => {
  it('skips no chat when the main list loads its next page', async () => {
    const server = new FakeServer(60, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(35));
    for (let i = 0; i < 5; i++) await move(`c${pad(i)}`, 'smith');
    expect(mainIds()).toHaveLength(30);
    scrollToEnd();
    await waitFor(() => expect(mainIds()).toHaveLength(55));
    expect(new Set(mainIds()).size).toBe(55);
  });

  it('skips no chat on Show more inside a group', async () => {
    const server = new FakeServer(30, ['Smith']);
    server.chats.forEach((c) => (c.group = 'smith'));
    show(server);
    openGroup(await screen.findByText('Smith').then(() => 'Smith'));
    await waitFor(() => expect(idsIn(groupEl('smith'))).toHaveLength(20));
    for (let i = 0; i < 3; i++) await move(`c${pad(i)}`, null, 'smith');
    fireEvent.click(screen.getByText('Show more'));
    await waitFor(() => expect(idsIn(groupEl('smith'))).toHaveLength(27));
  });

  it('skips no chat when one moves while the next page is loading', async () => {
    const server = new FakeServer(60, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(35));
    const reply = gate();
    server.holdReply = () => reply.promise;
    scrollToEnd();
    await waitFor(() => expect(server.listRequests).toHaveLength(2));
    await move('c00', 'smith');
    server.holdReply = undefined;
    reply.open();
    await waitFor(() => expect(mainIds()).toHaveLength(59));
    expect(mainIds()).not.toContain('c00');
  });

  it('loads more when moves leave the list too short to scroll', async () => {
    const server = new FakeServer(60, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(35));
    contentHeight = 50;
    await move('c00', 'smith');
    await waitFor(() => expect(mainIds()).toHaveLength(59));
  });

  it('shows a move at once and takes it back if it fails', async () => {
    const server = new FakeServer(3, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    openGroup('Smith');
    await screen.findByText('No chats in this group yet.');
    const request = gate();
    server.hold = (kind) => (kind === 'move' ? request.promise : undefined);
    server.failMoves = true;
    let done!: Promise<void>;
    act(() => {
      done = actions.moveThread(chat('c01'), 'smith').catch(() => undefined);
    });
    expect(idsIn(groupEl('smith'))).toEqual(['c01']);
    expect(mainIds()).toEqual(['c00', 'c02']);
    await act(async () => {
      request.open();
      await done;
    });
    expect(idsIn(groupEl('smith'))).toEqual([]);
    expect(mainIds()).toEqual(['c00', 'c01', 'c02']);
  });

  it('saves quick moves of one chat in order', async () => {
    const server = new FakeServer(3, ['A', 'B']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    const first = gate();
    server.hold = (kind, detail) =>
      kind === 'move' && detail.group_id === 'a' ? first.promise : undefined;
    let done!: Promise<unknown>;
    act(() => {
      done = Promise.all([
        actions.moveThread(chat('c01'), 'a'),
        actions.moveThread(chat('c01', 'a'), 'b')
      ]);
    });
    await act(async () => {
      first.open();
      await done;
    });
    expect(server.chats[1].group).toBe('b');
  });
});

describe('dragging chats', () => {
  const row = (id: string) =>
    document.querySelector<HTMLElement>(`#thread-${id} a`)!;
  const data = () => ({ setData: vi.fn(), dropEffect: 'none' });
  const pickUp = async (id: string) => {
    fireEvent.dragStart(row(id), { dataTransfer: data() });
    await pause(5);
  };
  const dropOn = async (target: HTMLElement) => {
    const allowed = !fireEvent.dragOver(target, { dataTransfer: data() });
    // Browsers send no drop to a target that did not accept the dragover.
    if (allowed) fireEvent.drop(target, { dataTransfer: data() });
    await pause(5);
    return allowed;
  };
  const mainList = () => document.getElementById('ungrouped-chats')!;
  const hint = () => screen.queryByText('Drop here to remove from the group');

  it('moves a chat into a closed group', async () => {
    const server = new FakeServer(3, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    await pickUp('c01');
    expect(hint()).toBeNull();
    expect(await dropOn(groupEl('smith'))).toBe(true);
    expect(mainIds()).toEqual(['c00', 'c02']);
    expect(server.chats[1].group).toBe('smith');
  });

  it('moves a chat dropped on another chat of an open group', async () => {
    const server = new FakeServer(3, ['Smith']);
    server.chats[0].group = 'smith';
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(2));
    openGroup('Smith');
    await waitFor(() => expect(idsIn(groupEl('smith'))).toEqual(['c00']));
    await pickUp('c01');
    await dropOn(row('c00'));
    expect(idsIn(groupEl('smith')).sort()).toEqual(['c00', 'c01']);
    expect(server.chats[1].group).toBe('smith');
  });

  it('takes a chat out of its group, also when the main list is empty', async () => {
    const server = new FakeServer(1, ['Smith']);
    server.chats[0].group = 'smith';
    show(server);
    openGroup(await screen.findByText('Smith').then(() => 'Smith'));
    await waitFor(() => expect(idsIn(groupEl('smith'))).toEqual(['c00']));
    await pickUp('c00');
    expect(hint()).not.toBeNull();
    expect(await dropOn(mainList())).toBe(true);
    expect(mainIds()).toEqual(['c00']);
    expect(server.chats[0].group).toBeNull();
    expect(hint()).toBeNull();
  });

  it('refuses a drop where the chat already is, and anything that is not a chat', async () => {
    const server = new FakeServer(3, ['Smith']);
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    expect(await dropOn(groupEl('smith'))).toBe(false);
    await pickUp('c01');
    expect(await dropOn(mainList())).toBe(false);
    fireEvent.dragEnd(row('c01'));
    await pause(5);
    expect(await dropOn(groupEl('smith'))).toBe(false);
    expect(server.chats.every((c) => c.group === null)).toBe(true);
  });

  it('puts the chat back when the server refuses the move', async () => {
    const server = new FakeServer(3, ['Smith']);
    server.failMoves = true;
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    await pickUp('c01');
    await dropOn(groupEl('smith'));
    await waitFor(() => expect(mainIds()).toEqual(['c00', 'c01', 'c02']));
  });
});

describe('changing groups and sort', () => {
  it('brings back every chat of a deleted group, loaded or not', async () => {
    const server = new FakeServer(30, ['Smith']);
    server.chats.slice(0, 25).forEach((c) => (c.group = 'smith'));
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(5));
    await act(() => actions.deleteGroup({ id: 'smith', name: 'Smith' }));
    await waitFor(() => expect(mainIds()).toHaveLength(30));
  });

  it('ignores a late reply for the previous sort', async () => {
    const server = new FakeServer(60, ['Smith']);
    server.chats[0].group = 'smith';
    const late = gate();
    server.holdReply = (r) =>
      r.sort === 'activity' ? late.promise : undefined;
    show(server);
    await waitFor(() => expect(server.listRequests).toHaveLength(1));
    act(() => setSort('name'));
    await waitFor(() => expect(mainIds()).toContain('c59'));
    const byName = mainIds();
    late.open();
    await pause(50);
    expect(mainIds()).toEqual(byName);
  });

  it('closes the New group dialog once the group exists, even if the move fails', async () => {
    const server = new FakeServer(3);
    server.failMoves = true;
    show(server);
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    act(() => setDialog({ mode: 'create', moveThreadId: 'c01' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), {
      target: { value: 'Smith' }
    });
    fireEvent.click(within(dialog).getByText('common.actions.confirm'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(mainIds()).toHaveLength(3));
    expect(server.groups.map((g) => g.name)).toEqual(['Smith']);
  });
});
