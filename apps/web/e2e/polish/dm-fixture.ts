import { expect, type APIRequestContext } from '@playwright/test';
import { API, ORIGIN, PW } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';

export async function dmUser(request: APIRequestContext, username: string) {
  const email = `${username}@qufox.dev`;
  const signup = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { username, email, password: PW },
  });
  const { accessToken, user } = (await signup.json()) as {
    accessToken: string;
    user: { id: string };
  };
  return {
    username,
    email,
    accessToken,
    id: user.id,
    headers: { authorization: `Bearer ${accessToken}`, origin: ORIGIN },
  };
}

type User = Awaited<ReturnType<typeof dmUser>>;

// Global DMs require an accepted friendship, not just a shared workspace.
export async function openDm(request: APIRequestContext, sender: User, peer: User) {
  const pending = await request.post(`${API}/me/friends/requests`, {
    headers: sender.headers,
    data: { username: peer.username },
  });
  await expect(pending).toBeOK();
  const { id } = (await pending.json()) as { id: string };
  const accepted = await request.post(`${API}/me/friends/${id}/accept`, { headers: peer.headers });
  await expect(accepted).toBeOK();
  const dm = await request.post(`${API}/me/dms`, {
    headers: sender.headers,
    data: { userId: peer.id },
  });
  await expect(dm).toBeOK();
  const { channelId } = (await dm.json()) as { channelId: string };
  expect(channelId).toBeTruthy();
  return channelId;
}

export async function sendDm(
  request: APIRequestContext,
  sender: User,
  channelId: string,
  content: string,
) {
  const sent = await request.post(`${API}/me/dms/${channelId}/messages`, {
    headers: { ...sender.headers, 'idempotency-key': crypto.randomUUID() },
    data: { content },
  });
  await expect(sent).toBeOK();
  return ((await sent.json()) as { message: { id: string } }).message.id;
}
