import { inviteAndJoin } from '../mobile/_helpers';
import { PRESENCE_OFFLINE_GRACE } from '@qufox/shared-types';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

/**
 * Task-021 polish harness — presence timing.
 *
 * After a forced close, check the offline state within 10s of the end
 * of the reconnect grace period (well before the session TTL).
 */
test.setTimeout(180_000);
test('polish: presence offline flips after force-close within presence session TTL (R1 detector)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `polp-${stamp.toString(36)}`;
  const owner = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polp-o-${stamp}@qufox.dev`, username: `polpo${stamp}`, password: PW },
  });
  const ownerToken = (await owner.json()).accessToken as string;
  const ownerUsername = `polpo${stamp}`;
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: 'PolishPresence', slug },
  });
  const wsId = (await ws.json()).id as string;
  const peer = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polp-p-${stamp}@qufox.dev`, username: `polpp${stamp}`, password: PW },
  });
  const peerToken = (await peer.json()).accessToken as string;
  await inviteAndJoin(request, ownerToken, wsId, peerToken);

  // Ready the observer first: peer login can outlast the E2E server's 5s idle window.
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await pageB.goto('/login', { waitUntil: 'networkidle' });
  await pageB.getByTestId('login-email').fill(`polp-p-${stamp}@qufox.dev`);
  await pageB.getByTestId('login-password').fill(PW);
  await pageB.getByTestId('login-submit').click();
  await expect(pageB).toHaveURL(new RegExp(`/w/${slug}`));
  await pageB.getByTestId('channel-general').click();

  const row = pageB
    .locator('[data-presence]')
    .filter({ has: pageB.getByTestId(`member-${ownerUsername}`) });
  await expect(row).toBeVisible();

  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await pageA.goto('/login', { waitUntil: 'networkidle' });
  await pageA.getByTestId('login-email').fill(`polp-o-${stamp}@qufox.dev`);
  await pageA.getByTestId('login-password').fill(PW);
  await pageA.getByTestId('login-submit').click();
  await expect(pageA).toHaveURL(new RegExp(`/w/${slug}`));
  await expect(row).toHaveAttribute('data-presence', 'online', { timeout: 5000 });

  const graceMs = PRESENCE_OFFLINE_GRACE * 1000;
  await ctxA.close();
  // S25 FR-P02: the gateway defers the final disconnect broadcast.
  await pageB.waitForTimeout(graceMs);
  await expect(row).toHaveAttribute('data-presence', 'offline', { timeout: 10_000 });
  await ctxB.close();
});
