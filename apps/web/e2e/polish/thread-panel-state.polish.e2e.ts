import { apiSendMessage } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

/**
 * Task-022 polish harness — Thread v2 panel state.
 *
 * Asserts:
 *  1. `?thread=<id>` URL reload → panel opens with correct root.
 *  2. Switching channel while thread open → panel closes (014 design).
 *  3. Thread close via ✕ returns to channel view without ?thread=.
 *  4. Typing into thread input then closing + reopening — draft
 *     persistence is DOCUMENTED (draft lost is acceptable; this
 *     asserts that the app doesn't crash + input is empty on reopen).
 */
test.setTimeout(90_000);
test('polish: thread panel URL reload + channel switch closes (R4-thread-panel-state)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `poltp-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `poltp-${stamp}@qufox.dev`, username: `poltp${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'ThreadState', slug },
  });
  const { id: wsId, defaultChannelId: chId } = (await ws.json()) as {
    id: string;
    defaultChannelId: string;
  };
  await request.post(`${API}/workspaces/${wsId}/channels`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'random', type: 'TEXT' },
  });
  const msgId = await apiSendMessage(request, token, wsId, chId, 'thread root');
  await apiSendMessage(request, token, wsId, chId, 'first reply', { parentMessageId: msgId });

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`poltp-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  // Direct URL reload → panel opens with correct root.
  await page.goto(`/w/${slug}/general?thread=${msgId}`);
  await expect(page.getByTestId('thread-panel')).toBeVisible();
  await expect(page.getByTestId('thread-root')).toBeVisible();
  await expect(page.getByTestId('thread-root')).toContainText('thread root');
  await expect(page.getByTestId('thread-panel')).toContainText('first reply');

  // Switching channel while thread open → panel closes.
  await page.getByTestId('channel-random').click();
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
  // URL should not carry the stale ?thread.
  expect(page.url()).not.toContain('thread=');

  // Re-open thread via URL.
  await page.goto(`/w/${slug}/general?thread=${msgId}`);
  await expect(page.getByTestId('thread-panel')).toBeVisible();

  // Close via ✕ → URL no longer has ?thread=.
  await page.getByTestId('thread-close').click();
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
  expect(page.url()).not.toContain('thread=');

  // Type a draft in the thread input, close panel, reopen → draft
  // is preserved (compose-store keyed by thread:<rootId>).
  await page.goto(`/w/${slug}/general?thread=${msgId}`);
  const threadInput = page.getByTestId('thread-input');
  await expect(threadInput).toBeVisible();
  await threadInput.fill('half-typed reply');
  await page.getByTestId('thread-close').click();
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
  // Drafts live in memory: reopen the same root without reloading the app.
  await page.getByTestId(`thread-open-${msgId}`).click();
  await expect(page.getByTestId('thread-input')).toHaveValue('half-typed reply');
});
