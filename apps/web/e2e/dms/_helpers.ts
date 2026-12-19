import { expect, type APIRequestContext } from '@playwright/test';
import { API, ORIGIN } from '../mobile/_helpers';

export async function becomeFriends(
  request: APIRequestContext,
  aTok: string,
  bTok: string,
  bUsername: string,
): Promise<void> {
  const req = await request.post(`${API}/me/friends/requests`, {
    headers: { authorization: `Bearer ${aTok}`, origin: ORIGIN },
    data: { username: bUsername },
  });
  expect(req.ok()).toBeTruthy();
  const pendingId = ((await req.json()) as { id: string }).id;
  const acc = await request.post(`${API}/me/friends/${pendingId}/accept`, {
    headers: { authorization: `Bearer ${bTok}`, origin: ORIGIN },
  });
  expect(acc.ok()).toBeTruthy();
}
