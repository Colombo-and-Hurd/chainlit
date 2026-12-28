import {
  act,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { ChainlitContext } from '@chainlit/react-client';

import SearchChats from './Search';

vi.mock('react-i18next', async (original) => ({
  ...(await original<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { exists: () => true },
    t: (key: string) => key
  })
}));

const TITLES = [
  { id: 'exact', name: 'Garcia letter', createdAt: '2025-01-05T12:00:00Z' },
  {
    id: 'loose',
    name: 'Letter about Garcia',
    createdAt: '2026-06-05T12:00:00Z'
  },
  { id: 'other', name: 'Lunch', createdAt: '2026-07-05T12:00:00Z' }
];

function Path() {
  return <div data-testid="path">{useLocation().pathname}</div>;
}

function setup(get = vi.fn(async () => reply(TITLES))) {
  render(
    <ChainlitContext.Provider value={{ get } as any}>
      <MemoryRouter>
        <SearchChats />
        <Path />
      </MemoryRouter>
    </ChainlitContext.Provider>
  );
  return get;
}
const reply = (threads: any[]) =>
  new Response(JSON.stringify({ data: { threads } }));
const toggle = () => fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
const type = (value: string) =>
  fireEvent.change(screen.getByRole('combobox'), { target: { value } });
const shown = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('SearchChats', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    Element.prototype.scrollIntoView = () => {};
  });

  it('loads titles only when opened, and not again while typing', async () => {
    const get = setup();
    expect(get).not.toHaveBeenCalled();
    toggle();
    await waitFor(() => expect(shown()).toHaveLength(3));
    expect(shown()[0]).toBe('Lunch'); // most recent first before typing
    type('gar');
    type('garcia');
    expect(shown()).toHaveLength(2);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/chat-groups/titles');
  });

  it('lists the best match first and opens it with Enter', async () => {
    setup();
    toggle();
    await waitFor(() => expect(shown()).toHaveLength(3));
    type('garcia letter');
    await waitFor(() => expect(shown()[0]).toContain('Garcia letter'));
    expect(shown()[1]).toContain('Letter about Garcia');
    await waitFor(() =>
      expect(
        screen.getAllByRole('option')[0].getAttribute('aria-selected')
      ).toBe('true')
    );
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByTestId('path').textContent).toBe('/thread/exact');
  });

  it('shows the part of the summary that matched', async () => {
    setup(
      vi.fn(async () =>
        reply([
          { ...TITLES[2], summary: 'Visa plan for Nguyen.', keywords: [] }
        ])
      )
    );
    toggle();
    await waitFor(() => expect(shown()).toEqual(['Lunch']));
    type('nguyen');
    expect(shown()[0]).toContain('Visa plan for Nguyen.');
  });

  it('reloads on reopening and ignores a late older reply', async () => {
    const replies: ((r: Response) => void)[] = [];
    const get = setup(
      vi.fn(() => new Promise<Response>((resolve) => replies.push(resolve)))
    );
    toggle();
    toggle();
    toggle();
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    await act(async () => replies[1](reply([TITLES[0]])));
    await waitFor(() => expect(shown()).toEqual(['Garcia letter']));
    await act(async () => replies[0](reply(TITLES)));
    expect(shown()).toEqual(['Garcia letter']);
  });

  it('says so when the titles cannot be loaded', async () => {
    setup(vi.fn(async () => Promise.reject(new Error('down'))));
    toggle();
    expect(await screen.findByText(/Could not load your chats/)).toBeTruthy();
  });
});
