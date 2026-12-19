import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);
test('user can flip to DnD from the BottomBar profile menu (task-019-C)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `dnd-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dnd-${stamp}@qufox.dev`, username: `dnd${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'DnDWs', slug },
  });

  await loginDesktop(page, `dnd-${stamp}@qufox.dev`, slug);

  const trigger = page.getByTestId('presence-status-trigger');
  await expect(trigger).toHaveAttribute('data-presence', 'online');

  await trigger.click();
  await page.getByTestId('presence-set-dnd').click();

  await expect(trigger).toHaveAttribute('data-presence', 'dnd');
  await expect(page.getByTestId('home-status')).toHaveText('방해 금지');
});

test('co-member sees the DnD status via presence:update subscription within 2s (task-019-C, reviewer HIGH)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `dndfan-${stamp.toString(36)}`;

  const owner = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: {
      email: `dndo-${stamp}@qufox.dev`,
      username: `dndo${stamp}`,
      password: PW,
    },
  });
  const { accessToken: ownerToken, user: ownerUser } = (await owner.json()) as {
    accessToken: string;
    user: { id: string };
  };
  const ownerUsername = `dndo${stamp}`;

  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: 'DnDFan', slug },
  });
  const wsId = (await ws.json()).id as string;

  const peer = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: {
      email: `dndp-${stamp}@qufox.dev`,
      username: `dndp${stamp}`,
      password: PW,
    },
  });
  const peerToken = (await peer.json()).accessToken as string;
  const invite = await request.post(`${API}/workspaces/${wsId}/invites`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { maxUses: 5 },
  });
  const inviteBody = await invite.json();
  const code = inviteBody.invite?.code ?? inviteBody.code;
  await request.post(`${API}/invites/${code}/accept`, {
    headers: { authorization: `Bearer ${peerToken}`, origin: ORIGIN },
  });

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();
  await loginDesktop(ownerPage, `dndo-${stamp}@qufox.dev`, slug);

  const peerCtx = await browser.newContext();
  const peerPage = await peerCtx.newPage();
  // Viewport subscriptions are debounced; wait for the owner snapshot before changing status.
  let subscribed = false;
  peerPage.on('websocket', (socket) => {
    // A quick close/reopen can coalesce into no viewport change. Only a
    // real unsubscribe invalidates the snapshot we already received.
    socket.on('framesent', ({ payload }) => {
      if (
        typeof payload === 'string' &&
        payload.includes('presence:unsubscribe') &&
        payload.includes(ownerUser.id)
      ) {
        subscribed = false;
      }
    });
    socket.on('framereceived', ({ payload }) => {
      if (
        typeof payload === 'string' &&
        payload.includes('presence:bulk') &&
        payload.includes(ownerUser.id)
      ) {
        subscribed = true;
      }
    });
  });
  await loginDesktop(peerPage, `dndp-${stamp}@qufox.dev`, slug);

  const column = peerPage.getByTestId('member-column');
  const toggle = peerPage.getByTestId('topbar-members-toggle');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(column).toBeVisible();
  const ownerMemberRow = column.locator('[data-presence]').filter({
    has: peerPage.getByTestId(`member-${ownerUsername}`),
  });
  await expect(ownerMemberRow).toHaveAttribute('data-presence', 'online');

  await expect.poll(() => subscribed).toBe(true);

  // Owner flips to DnD.
  await ownerPage.getByTestId('presence-status-trigger').click();
  await Promise.all([
    ownerPage.getByTestId('presence-set-dnd').click(),
    expect(ownerMemberRow).toHaveAttribute('data-presence', 'dnd', { timeout: 2000 }),
  ]);
  await expect(ownerPage.getByTestId('presence-status-trigger')).toHaveAttribute(
    'data-presence',
    'dnd',
  );
});
