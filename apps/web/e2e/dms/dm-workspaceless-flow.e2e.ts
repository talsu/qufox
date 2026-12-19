import { becomeFriends } from './_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

/**
 * task-039-A regression spec for hot-fix series `a425a3c` /
 * `c5146ff` / `712e199` / `e678195` / `58a785c`. End-to-end
 * Global DM flow on desktop AND mobile (375x667 viewport):
 *   - signup two users + befriend over the API
 *   - desktop: open /dm, pick the friend, send a message,
 *     reload, expect history to come back
 *   - mobile: same flow via /dms list → /dms/:userId chat
 *   - URL must NOT contain a workspaceId segment
 */

const PW = 'Quanta-Beetle-Nebula-42!';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(120_000);

async function signup(request: import('@playwright/test').APIRequestContext, prefix: string) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 99999)}`;
  const email = `${prefix}-${stamp}@qufox.dev`;
  const username = `${prefix}${stamp}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email, username, password: PW },
  });
  if (!res.ok()) throw new Error(`signup failed: ${res.status()}`);
  const body = (await res.json()) as { accessToken: string; user: { id: string } };
  return { email, username, userId: body.user.id, accessToken: body.accessToken };
}

async function loginUI(page: import('@playwright/test').Page, email: string) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await page.waitForURL((url) => url.pathname !== '/login');
}

// A rendered optimistic bubble alone does not guarantee a persisted message.
function waitForDmSend(page: import('@playwright/test').Page) {
  return page.waitForResponse(
    (res) => res.request().method() === 'POST' && /\/me\/dms\/[^/]+\/messages$/.test(res.url()),
  );
}

test('desktop: workspaceless DM send + history survives reload', async ({ browser, request }) => {
  const a = await signup(request, 'dwa');
  const b = await signup(request, 'dwb');
  await becomeFriends(request, a.accessToken, b.accessToken, b.username);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  await loginUI(page, a.email);
  await expect(page.getByTestId('home-username')).toBeVisible();
  await page.goto('/dm');
  await expect(page.getByTestId('dm-shell-root')).toBeVisible();

  // Click the friend in the side panel.
  await page.getByTestId(`dm-side-friend-${b.username}`).click();
  await expect(page).toHaveURL(new RegExp(`/dm/${b.userId}$`));
  // URL must not be workspace-scoped.
  expect(page.url()).not.toMatch(/\/w\//);

  // Wait for the message column to mount.
  await expect(page.getByTestId(`msg-column-${b.username}`)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('msg-input').fill('hello workspaceless');
  const sent = waitForDmSend(page);
  await page.getByTestId('msg-input').press('Enter');
  expect((await sent).ok()).toBeTruthy();
  await expect(page.getByText('hello workspaceless').first()).toBeVisible();

  // Reload — history should still be there.
  await page.reload();
  await expect(page.getByText('hello workspaceless').first()).toBeVisible({ timeout: 15_000 });
  expect(page.url()).not.toMatch(/\/w\//);
  await ctx.close();
});

test('mobile (375x667): same flow via /dms list', async ({ browser, request }) => {
  const a = await signup(request, 'dwma');
  const b = await signup(request, 'dwmb');
  await becomeFriends(request, a.accessToken, b.accessToken, b.username);

  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 } });
  const page = await ctx.newPage();
  await loginUI(page, a.email);
  // Open the mobile DM list after login.
  await page.goto('/dms');
  await expect(page.getByTestId('mobile-dm-list')).toBeVisible();

  await page.getByTestId('mobile-dm-fab-new').click();
  await page.getByTestId(`mobile-dm-new-candidate-${b.username}`).click();
  // Mobile chat URL — no workspace segment.
  await expect(page).toHaveURL(new RegExp(`/dms/${b.userId}`));
  expect(page.url()).not.toMatch(/\/w\//);
  await expect(page.getByTestId('mobile-dm-chat')).toBeVisible();

  await page.getByTestId('mobile-msg-input').fill('hello mobile workspaceless');
  const sent = waitForDmSend(page);
  await page.getByTestId('mobile-composer-send').click();
  expect((await sent).ok()).toBeTruthy();
  await expect(page.getByText('hello mobile workspaceless').first()).toBeVisible({
    timeout: 15_000,
  });

  // task-039 review MED-2: explicitly cover the regression that hot-fix
  // c5146ff targeted (useMessageHistory enabled gate skipping null
  // workspaceId). After reload the mobile chat must still surface the
  // history just sent.
  await page.reload();
  await expect(page.getByText('hello mobile workspaceless').first()).toBeVisible({
    timeout: 15_000,
  });
  expect(page.url()).not.toMatch(/\/w\//);
  await ctx.close();
});
