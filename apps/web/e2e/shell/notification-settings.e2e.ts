import { apiSendMessage, bootstrapWorkspace, inviteAndJoin } from '../mobile/_helpers';
import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect, errors } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);
test('notification settings: flip MENTION to OFF silences toast, BOTH restores it (task-019-D)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `notif-${stamp.toString(36)}`;

  const owner = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `notif-ow-${stamp}@qufox.dev`, username: `notifow${stamp}`, password: PW },
  });
  const ownerToken = (await owner.json()).accessToken as string;
  const { workspaceId: wsId, channelIds } = await bootstrapWorkspace(request, ownerToken, {
    name: 'Notif',
    slug,
    channels: ['general'],
  });

  const target = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: {
      email: `notif-tg-${stamp}@qufox.dev`,
      username: `notiftg${stamp}`,
      password: PW,
    },
  });
  const targetToken = (await target.json()).accessToken as string;
  const targetUsername = `notiftg${stamp}`;
  await inviteAndJoin(request, ownerToken, wsId, targetToken);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginDesktop(page, `notif-tg-${stamp}@qufox.dev`, slug);

  // Open settings from the BottomBar dropdown.
  // task-020-C: explicitly await the preferences fetch before clicking
  // a radio. Without this, the radio-click races the GET and the
  // dispatcher's synchronous lookup can still see the PREV cached
  // channel (BOTH) when the mention fans out. Response-level wait is
  // what flipped the spec from "3× flake on GHA" to "stable".
  const prefsLoaded = page.waitForResponse(
    (r) =>
      r.url().includes('/me/notification-preferences') &&
      r.request().method() === 'GET' &&
      r.status() === 200,
  );
  // Capture delivery even if the recipient's socket beats the sender's POST response.
  const mentions: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload === 'string' && payload.includes('"mention:new"')) mentions.push(payload);
    });
  });
  await page.goto('/settings/notifications');
  await expect(page.getByTestId('notification-settings-page')).toBeVisible();
  await prefsLoaded;

  async function setMention(value: 'OFF' | 'BOTH') {
    const radio = page.getByTestId(`notif-radio-${wsId}-MENTION-${value}`);
    const refreshed = page.waitForResponse(
      (r) => r.url().endsWith('/me/notification-preferences') && r.request().method() === 'GET',
    );
    await radio.click();
    expect((await refreshed).ok()).toBe(true);
    await expect(radio).toBeChecked();
  }

  // Flip MENTION on this workspace to OFF.
  await page.getByTestId(`notif-tab-${wsId}`).click();
  await setMention('OFF');

  async function sendMention(marker: string) {
    const id = await apiSendMessage(
      request,
      ownerToken,
      wsId,
      channelIds.general,
      `${marker} @${targetUsername}`,
    );
    expect(id).not.toBe('');
    await expect
      .poll(() => mentions.some((frame) => frame.includes(id) && frame.includes(marker)))
      .toBe(true);
    return page.getByTestId('toast-mention').filter({ hasText: marker });
  }

  const muted = await sendMention(`off-${stamp}`);
  // A transient toast during the OFF window is a failure, even if it later disappears.
  await expect(muted.waitFor({ state: 'attached', timeout: 2000 })).rejects.toBeInstanceOf(
    errors.TimeoutError,
  );
  await expect(page.getByTestId('toast-mention')).toHaveCount(0);

  // Flip back to BOTH.
  await setMention('BOTH');

  const restored = await sendMention(`both-${stamp}`);
  await expect(restored).toBeVisible();
  expect(await muted.count()).toBe(0);
});
