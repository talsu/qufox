import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { HealthResponseSchema } from '@qufox/shared-types';

const originalFetch = globalThis.fetch;

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.setSystemTime(new Date('2025-01-01T00:00:00Z'));
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

describe('session restoration', () => {
  const user = {
    id: '73313e42-6e15-4476-b427-0aadeb64312f',
    username: 'tester',
    email: 'test@example.invalid',
    emailVerified: true,
    createdAt: '2025-01-01T00:00:00Z',
  };
  const input = { email: user.email, username: user.username, password: 'fixture-password' };

  afterEach(async () => {
    (await import('./api')).setAccessToken(null);
  });

  it('expires the session once on shared refresh denial even without a provider', async () => {
    const api = await import('./api');
    api.setAccessToken('old-session');
    const ended = vi.fn();
    const off = api.onForcedLogout(ended);
    globalThis.fetch = vi.fn(async () => Response.json({}, { status: 401 }));
    try {
      const results = await Promise.allSettled([api.apiRequest('/one'), api.apiRequest('/two')]);
      expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
      expect(globalThis.fetch).toHaveBeenCalledTimes(3);
      expect(ended).toHaveBeenCalledTimes(1);
      expect(api.getAccessToken()).toBeNull();
    } finally {
      off();
    }
  });

  it('does not replay a previous account request after failed then successful login', async () => {
    const api = await import('./api');
    api.setAccessToken('old-session');
    const late = deferredResponse();
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ user, accessToken: 'new-session' }));
    const old = api.apiRequest('/old', { method: 'POST' });
    await expect(api.login(input)).rejects.toMatchObject({ status: 401 });
    expect(api.getAccessToken()).toBe('old-session');
    await api.login(input);
    late.resolve(Response.json({}, { status: 401 }));
    await expect(old).rejects.toMatchObject({ status: 401 });
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    expect(api.getAccessToken()).toBe('new-session');
  });

  it('shares a pending me lookup and allows its 401 retry outside the cookie queue', async () => {
    const api = await import('./api');
    const me = deferredResponse();
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ accessToken: 'old-session' }))
      .mockReturnValueOnce(me.promise)
      .mockResolvedValueOnce(Response.json({ accessToken: 'new-session' }))
      .mockResolvedValueOnce(Response.json(user));
    const first = api.tryRestoreSession();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    const second = api.tryRestoreSession();
    me.resolve(Response.json({}, { status: 401 }));
    expect(await Promise.all([first, second])).toEqual([user, user]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(4);
  });

  it.each(['logout', 'login', 'signup'] as const)(
    'waits for refresh Set-Cookie before %s and discards the old restore',
    async (action) => {
      const api = await import('./api');
      api.setAccessToken('old-session');
      const refresh = deferredResponse();
      const calls: string[] = [];
      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const endpoint = String(url).split('/').pop()!;
        calls.push(endpoint);
        if (endpoint === 'refresh') return refresh.promise;
        return Response.json({ user, accessToken: 'new-session' });
      });
      const restoring = api.tryRestoreSession();
      await vi.waitFor(() => expect(calls).toEqual(['refresh']));
      const change = action === 'logout' ? api.logout() : api[action](input);
      await Promise.resolve();
      const beforeResponse = [...calls];
      refresh.resolve(Response.json({ accessToken: 'late-session' }));
      await change;
      expect(beforeResponse).toEqual(['refresh']);
      expect(await restoring).toBeNull();
      expect(calls).toEqual(['refresh', action]);
      expect(api.getAccessToken()).toBe(action === 'logout' ? null : 'new-session');
    },
  );

  it('retries a delayed 401 with the already refreshed token without rotating twice', async () => {
    const { apiRequest, setAccessToken } = await import('./api');
    setAccessToken('old-session');
    const late = deferredResponse();
    const request = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ accessToken: 'fresh-session' }))
      .mockResolvedValueOnce(Response.json('first'))
      .mockResolvedValueOnce(Response.json('second'));
    globalThis.fetch = request;
    const slow = apiRequest('/slow');
    expect(await apiRequest('/fast')).toBe('first');
    late.resolve(Response.json({}, { status: 401 }));
    expect(await slow).toBe('second');
    expect(request).toHaveBeenLastCalledWith(
      expect.stringMatching(/\/slow$/),
      expect.objectContaining({ headers: { authorization: 'Bearer fresh-session' } }),
    );
  });

  it('rotates a single refresh cookie only once across concurrent mounts, then releases it', async () => {
    const { tryRestoreSession, setAccessToken } = await import('./api');
    setAccessToken(null);
    let count = 0;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/auth/refresh')) {
        count++;
        return new Response(JSON.stringify({ accessToken: 'session-fixture-' + count }));
      }
      return new Response(JSON.stringify(user));
    });
    try {
      expect(await Promise.all([tryRestoreSession(), tryRestoreSession()])).toEqual([user, user]);
      expect(count).toBe(1);
      expect(globalThis.fetch).toHaveBeenCalledTimes(2); // refresh + me
      await tryRestoreSession();
      expect(count).toBe(2);
    } finally {
      setAccessToken(null);
    }
  });

  it('never installs a late refresh after a local logout', async () => {
    const { tryRestoreSession, setAccessToken, getAccessToken } = await import('./api');
    setAccessToken(null);
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ accessToken: 'late-session-fixture' })),
    );
    const restoring = tryRestoreSession();
    setAccessToken(null);
    expect(await restoring).toBeNull();
    expect(getAccessToken()).toBeNull();
  });
});

describe('api.fetchHealth', () => {
  it('parses a valid health response', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ status: 'ok', version: '0.1.0', uptime: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ) as typeof fetch;
    const { fetchHealth } = await import('./api');
    const res = await fetchHealth();
    expect(HealthResponseSchema.parse(res).status).toBe('ok');
  });
});
