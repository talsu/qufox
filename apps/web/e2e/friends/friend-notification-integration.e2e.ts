import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);

/**
 * task-032-E integration: the FRIEND_REQUEST event type is exposed
 * through /me/notification-preferences. (The outbox dispatch + toast
 * wiring is TODO-follow — API enum + settings UI are the vertical slice.)
 */
test('FRIEND_REQUEST preference row writable via API', async ({ request }) => {
  const stamp = Date.now();
  const a = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `frn-${stamp}@qufox.dev`, username: `frn${stamp}`, password: PW },
  });
  const body = (await a.json()) as { accessToken: string };

  const upsert = await request.put(`${API}/me/notification-preferences`, {
    headers: { authorization: `Bearer ${body.accessToken}`, origin: ORIGIN },
    data: { eventType: 'FRIEND_REQUEST', channel: 'OFF' },
  });
  await expect(upsert).toBeOK();
  const prefs = await request.get(`${API}/me/notification-preferences`, {
    headers: { authorization: `Bearer ${body.accessToken}`, origin: ORIGIN },
  });
  await expect(prefs).toBeOK();
  const pbody = (await prefs.json()) as {
    preferences: Array<{ eventType: string; channel: string }>;
  };
  expect(
    pbody.preferences.some((p) => p.eventType === 'FRIEND_REQUEST' && p.channel === 'OFF'),
  ).toBe(true);
});
