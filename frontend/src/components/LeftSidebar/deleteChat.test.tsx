// Merlin: a chat leaves the screen when the user deletes it, also while a slow server still lists it.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RecoilRoot, useSetRecoilState } from 'recoil';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ThreadPage from '@/pages/Thread';

import {
  ChainlitContext,
  currentThreadIdState,
  messagesState
} from '@chainlit/react-client';

import { SidebarProvider } from '@/components/ui/sidebar';

import { ThreadHistory } from './ThreadHistory';
import { mainListReloadState } from './chatOrganization';

const resumed: string[] = [];

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    promise: (work: Promise<unknown>, on: any) =>
      work.then(on.success, on.error)
  }
}));
// The real hook goes through SWR, which resolves its own copy of React under vitest.
vi.mock('@chainlit/react-client', async (original) => ({
  ...(await original<typeof import('@chainlit/react-client')>()),
  useConfig: () => ({ config: { threadResumable: true } })
}));
vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { exists: () => true },
    t: (key: string, options?: any) =>
      typeof options === 'string' ? options : options?.defaultValue || key
  })
}));
vi.mock('pages/Page', () => ({
  default: ({ children }: { children: ReactNode }) => (
    <SidebarProvider>
      <ThreadHistory />
      {children}
    </SidebarProvider>
  )
}));
vi.mock('@/components/chat', () => ({ default: () => <p>chat window</p> }));
vi.mock('@/components/ReadOnlyThread', () => ({ ReadOnlyThread: () => null }));
vi.mock('@/components/AutoResumeThread', () => ({
  default: ({ id }: { id: string }) => {
    resumed.push(id);
    return null;
  }
}));

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
};

let path = '';
let reloadList: () => void;

function Probe() {
  path = useLocation().pathname;
  const setReload = useSetRecoilState(mainListReloadState);
  reloadList = () => setReload((n) => n + 1);
  return null;
}

// Lists a chat until its delete has ended, like the real server. Chat c is in the group Smith.
function show(openChat: string, { fail = false, groups = false } = {}) {
  const done = gate();
  let chats = groups ? ['a', 'b', 'c'] : ['a', 'b'];
  const createdAt = '2026-01-01T00:00:00Z';
  const row = (id: string) => ({ id, name: `Chat ${id}`, createdAt });
  const lists = vi.fn();
  const api = {
    buildEndpoint: (p: string) => `https://merlin.test${p}`,
    get: async (p: string) => {
      lists();
      const inGroup = p.includes('group=smith');
      const threads = chats
        .filter((id) => (id === 'c') === inGroup)
        .map((id) => ({
          ...row(id),
          metadata: { group_id: inGroup ? 'smith' : null }
        }));
      const data = { threads, next_cursor: null };
      return new Response(JSON.stringify({ data }));
    },
    listThreads: async () => {
      lists();
      return { pageInfo: { hasNextPage: false }, data: chats.map(row) };
    },
    deleteThread: async (id: string) => {
      await done.promise;
      if (fail) throw new Error('delete failed');
      chats = chats.filter((c) => c !== id);
    }
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      groups
        ? new Response(
            JSON.stringify({
              data: { groups: [{ id: 'smith', name: 'Smith' }] }
            })
          )
        : new Response('', { status: 404 })
    )
  );
  render(
    <ChainlitContext.Provider value={api as any}>
      <RecoilRoot
        initializeState={({ set }) => {
          set(currentThreadIdState, openChat);
          set(messagesState, [{ id: 'm', output: 'hello' } as any]);
        }}
      >
        <MemoryRouter initialEntries={[`/thread/${openChat}`]}>
          <Probe />
          <Routes>
            <Route path="/thread/:id" element={<ThreadPage />} />
            <Route
              path="/"
              element={
                <SidebarProvider>
                  <ThreadHistory />
                  <p>home</p>
                </SidebarProvider>
              }
            />
          </Routes>
        </MemoryRouter>
      </RecoilRoot>
    </ChainlitContext.Provider>
  );
  return { done, lists };
}

const row = (id: string) => document.getElementById(`thread-${id}`);
const pause = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

async function deleteChat(id: string) {
  await waitFor(() => expect(row(id)).not.toBeNull());
  fireEvent.keyDown(row(id)!.querySelector('#thread-options')!, {
    key: 'Enter'
  });
  await waitFor(() =>
    expect(document.getElementById('delete-thread')).not.toBeNull()
  );
  fireEvent.click(document.getElementById('delete-thread')!);
  fireEvent.click(await screen.findByText('common.actions.confirm'));
}

beforeEach(() => {
  resumed.length = 0;
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each([
  ['with chat groups', true],
  ['without chat groups', false]
])('deleting a chat %s', (_, groups) => {
  it('leaves the open chat at once and does not load it again', async () => {
    const { done, lists } = show('a', { groups });
    await deleteChat('a');
    expect(path).toBe('/');
    expect(row('a')).toBeNull();
    const before = lists.mock.calls.length;
    act(() => reloadList());
    await waitFor(() =>
      expect(lists.mock.calls.length).toBeGreaterThan(before)
    );
    await pause(400);
    expect(row('a')).toBeNull();
    expect(row('b')).not.toBeNull();
    done.open();
    await pause(50);
    expect(row('a')).toBeNull();
    expect(resumed).toEqual([]);
  });

  it('shows the chat again when the delete fails', async () => {
    const { done } = show('a', { groups, fail: true });
    await deleteChat('a');
    expect(row('a')).toBeNull();
    done.open();
    await waitFor(() => expect(row('a')).not.toBeNull());
  });

  it('stays in the open chat when another one is deleted', async () => {
    const { done } = show('a', { groups });
    await deleteChat('b');
    expect(row('b')).toBeNull();
    done.open();
    await pause(400);
    expect(path).toBe('/thread/a');
    expect(screen.getByText('chat window')).not.toBeNull();
    expect(row('b')).toBeNull();
  });
});

describe('deleting a chat in a group', () => {
  beforeEach(() => {
    localStorage.setItem('merlin.openChatGroups', '["smith"]');
  });

  it('hides it at once', async () => {
    const { done } = show('c', { groups: true });
    await deleteChat('c');
    expect(path).toBe('/');
    await pause(400);
    expect(row('c')).toBeNull();
    expect(row('a')).not.toBeNull();
    done.open();
    await pause(50);
    expect(row('c')).toBeNull();
    expect(resumed).toEqual([]);
  });

  it('shows it again when the delete fails', async () => {
    const { done } = show('c', { groups: true, fail: true });
    await deleteChat('c');
    expect(row('c')).toBeNull();
    done.open();
    await waitFor(() => expect(row('c')?.closest('#chat-groups')).toBeTruthy());
  });
});
