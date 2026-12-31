// Merlin: a failed request shows a reason. HTTP/2 answers have no status text, like on Azure.
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecoilRoot } from 'recoil';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChainlitAPI, ClientError } from '@chainlit/react-client';

import { ReadOnlyThread } from './ReadOnlyThread';

let threadError: unknown;

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
// The real hook goes through SWR, which resolves its own copy of React under vitest.
vi.mock('@chainlit/react-client', async (original) => ({
  ...(await original<typeof import('@chainlit/react-client')>()),
  useConfig: () => ({}),
  useApi: () => ({ error: threadError, isLoading: false })
}));

const failedGet = async (status: number, body: string, statusText = '') => {
  vi.stubGlobal(
    'fetch',
    async () => new Response(body, { status, statusText })
  );
  const api = new ChainlitAPI('http://merlin.test', 'webapp');
  return (await api.get('/project/thread/a').catch((e) => e)) as ClientError;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('the text of a failed request', () => {
  it.each([
    [404, '{"detail":"Thread not found"}', '', 'Thread not found'],
    [500, 'oops', '', 'Error 500'],
    [422, '{"detail":[{"msg":"bad"}]}', '', 'Error 422'],
    [404, '{"detail":"No chat"}', 'Not Found', 'Not Found: No chat']
  ])('%i %s "%s" says %s', async (status, body, statusText, text) => {
    const error = await failedGet(status, body, statusText);
    expect(error.toString()).toBe(text);
    expect(error.message).toBe(statusText || text);
  });
});

describe('a chat that cannot be opened', () => {
  it.each([
    [404, 'Chat no longer available'],
    [503, 'Try again later']
  ])('%i says %s', async (status, reason) => {
    threadError = await failedGet(status, '{"detail":"Try again later"}');
    render(
      <RecoilRoot>
        <MemoryRouter initialEntries={['/share/a']}>
          <ReadOnlyThread id="a" />
        </MemoryRouter>
      </RecoilRoot>
    );
    expect(toast.error).toHaveBeenCalledWith(
      `Failed to load thread: ${reason}`
    );
  });
});
