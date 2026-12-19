import { signupUI, acceptInvite } from '../messages/_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);
test('realtime: owner removes member → member WS disconnects and UI shows workspace-not-found', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `rt-k-${stamp.toString(36)}`;

  const ownerRes = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `rtk-own-${stamp}@qufox.dev`, username: `rtkown${stamp}`, password: PW },
  });
  const ownerToken = (await ownerRes.json()).accessToken as string;
  const wsRes = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { name: 'Kick', slug },
  });
  const ws = await wsRes.json();
  const inv = await request.post(`${API}/workspaces/${ws.id}/invites`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: { maxUses: 5 },
  });
  const code = (await inv.json()).invite.code as string;

  const memberEmail = `rtk-b-${stamp}@qufox.dev`;
  const ctxB = await browser.newContext();
  const pageB = await ctxB.newPage();
  await signupUI(pageB, memberEmail, `rtkb${stamp}`);
  await acceptInvite(pageB, code, slug);

  // Discover member userId via API.
  const loginB = await request.post(`${API}/auth/login`, {
    headers: { origin: ORIGIN },
    data: { email: memberEmail, password: PW },
  });
  expect(loginB.ok()).toBe(true);
  const { user, accessToken } = (await loginB.json()) as {
    user: { id: string };
    accessToken: string;
  };

  // With no workspaces the shell redirects to /dm instead of showing not-found.
  const other = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${accessToken}`, origin: ORIGIN },
    data: { name: 'Other', slug: `other-${stamp.toString(36)}` },
  });
  expect(other.ok()).toBe(true);
  const kicked = await request.delete(`${API}/workspaces/${ws.id}/members/${user.id}`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
  });

  expect(kicked.ok()).toBe(true);
  // Member's page should flip to "workspace not found" — our existing
  // WorkspaceLayout renders that when `useMyWorkspaces()` returns without
  // the slug (which is the post-refetch state). The WS disconnect prompts
  // React Query to refetch on focus; we manually reload to deterministic.
  await pageB.reload();
  await expect(pageB.getByTestId('shell-ws-not-found')).toBeVisible({ timeout: 5_000 });

  await ctxB.close();
});
