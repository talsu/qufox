import { signupUI, acceptInvite, goToChannel, sendMessage } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);
test('send + see message in the same browser; second browser needs reload (task-005 will remove that)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `ms-s-${stamp.toString(36)}`;

  // Owner setup
  const ownerRes = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `ms-own-${stamp}@qufox.dev`, username: `msown${stamp}`, password: PW },
  });
  const ownerToken = (await ownerRes.json()).accessToken as string;
  const wsRes = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: 'MsgWs', slug },
  });
  const ws = await wsRes.json();
  const inv = await request.post(`${API}/workspaces/${ws.id}/invites`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { maxUses: 5 },
  });
  const code = (await inv.json()).invite.code as string;

  // Owner creates a channel via API so the UI test doesn't hinge on dnd.
  const chRes = await request.post(`${API}/workspaces/${ws.id}/channels`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: `g-${stamp.toString(36).slice(-5)}`, type: 'TEXT' },
  });
  const channelName: string = (await chRes.json()).name;

  // Member B signs up + accepts invite via UI
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await signupUI(pageA, `ms-a-${stamp}@qufox.dev`, `msa${stamp}`);
  await acceptInvite(pageA, code, slug);
  await goToChannel(pageA, slug, channelName);

  // Browser A sends a message
  const messageId = await sendMessage(pageA, 'hello from A');

  // Browser B (different user) — without the realtime fan-out from task-005,
  // a plain load should see the message via the history GET.
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await signupUI(pageB, `ms-b-${stamp}@qufox.dev`, `msb${stamp}`);
  await acceptInvite(pageB, code, slug);
  await goToChannel(pageB, slug, channelName);
  const received = pageB.getByTestId(`msg-content-${messageId}`);
  await expect(received).toBeVisible();
  await expect(received).toHaveText('hello from A');

  await ctxA.close();
  await ctxB.close();
});
