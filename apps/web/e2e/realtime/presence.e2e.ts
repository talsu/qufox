import { signupUI, acceptInvite, openChannel } from '../messages/_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);
test('realtime presence: online dot appears on sidebar as member connects', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `rt-p-${stamp.toString(36)}`;
  const ownerRes = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `rtp-own-${stamp}@qufox.dev`, username: `rtpown${stamp}`, password: PW },
  });
  const ownerToken = (await ownerRes.json()).accessToken as string;
  const wsRes = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: 'RT', slug },
  });
  const ws = await wsRes.json();
  const inv = await request.post(`${API}/workspaces/${ws.id}/invites`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { maxUses: 5 },
  });
  const code = (await inv.json()).invite.code as string;

  const memberUsername = `rtpmem${stamp}`;
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await signupUI(pageB, `rtp-b-${stamp}@qufox.dev`, memberUsername);
  await acceptInvite(pageB, code, slug);

  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await openChannel(pageA, `rtp-own-${stamp}@qufox.dev`, slug);
  const dot = pageA.getByTestId(`member-${memberUsername}`).locator('.qf-avatar__status');
  await expect(dot).toBeVisible();
  await expect(dot).toHaveClass(/qf-avatar__status--online/, { timeout: 5_000 });

  await ctxA.close();
  await ctxB.close();
});
