import { verifiedSignup } from '../verified-signup';
import { bootstrapWorkspace, apiSendMessage } from '../mobile/_helpers';
import { test, expect, type Locator } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const ORIGIN = 'http://localhost:45173';

/**
 * Task-021 polish harness — Korean IME composition.
 *
 * Scenario: while an IME composition is in-flight (compositionstart
 * fired, compositionend NOT yet), pressing Enter must NOT send the
 * message. Compositionend followed by Enter sends exactly one clean
 * message.
 *
 * Playwright limitation: we can't drive a real Hangul IME, so we
 * synthesise the composition lifecycle, including isComposing on keydown.
 * The assertion surface is the network —
 * either a /messages POST fires (bug) or it doesn't (fix).
 */
async function composingEnter(input: Locator, text: string): Promise<void> {
  await input.focus();
  await input.dispatchEvent('compositionstart', { bubbles: true });
  await input.fill(text);
  await input.dispatchEvent('compositionupdate', { bubbles: true, data: text });
  await input.dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    isComposing: true,
    bubbles: true,
  });
}

test.setTimeout(60_000);
test('polish: Enter during IME composition does NOT send (R1-ime-enter-half-sends)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `poli-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `poli-${stamp}@qufox.dev`, username: `poli${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await bootstrapWorkspace(request, token, { name: 'IME', slug, channels: ['general'] });

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`poli-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  const input = page.getByTestId('msg-input');
  await input.click();

  // Track POSTs to the messages endpoint.
  let messagesPosted = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/messages(\?|$)/.test(req.url())) {
      messagesPosted += 1;
    }
  });

  // Phase 1: composition in progress. Enter must NOT send.
  await composingEnter(input, '하');
  await page.waitForTimeout(400);
  expect(messagesPosted).toBe(0);
  await expect(input).toHaveValue('하');

  await input.dispatchEvent('compositionend', { bubbles: true, data: '하' });
  await page.keyboard.press('Enter');
  await expect.poll(() => messagesPosted).toBe(1);
});

// Reviewer R1 HIGH coverage: ThreadPanel's reply composer got the
// identical Enter-during-composition guard; this case exercises it so
// a future refactor can't silently reintroduce the bug.
test('polish: Enter during IME composition on thread reply does NOT send (R1-ime-enter-thread)', async ({
  page,
  request,
}) => {
  const stamp = Date.now() + 42;
  const slug = `polit-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polit-${stamp}@qufox.dev`, username: `polit${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, token, {
    name: 'IMEThread',
    slug,
    channels: ['general'],
  });
  const msgId = await apiSendMessage(
    request,
    token,
    workspaceId,
    channelIds.general!,
    'thread root',
  );

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polit-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  await page.goto(`/w/${slug}/general?thread=${msgId}`);
  const threadInput = page.getByTestId('thread-input');
  await expect(threadInput).toBeVisible();

  let postsToReply = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/messages(\?|$)/.test(req.url())) {
      postsToReply += 1;
    }
  });

  await composingEnter(threadInput, '하');
  await page.waitForTimeout(400);
  expect(postsToReply).toBe(0);
  await expect(threadInput).toHaveValue('하');

  await threadInput.dispatchEvent('compositionend', { bubbles: true, data: '하' });
  await page.keyboard.press('Enter');
  await expect.poll(() => postsToReply).toBe(1);
});

// Reviewer R2 discovery: MessageItem's inline edit input had the same
// Enter-during-composition bug — editing a message + pressing Enter
// mid-composition saved a half-formed syllable. Regression harness
// mirrors the composer / thread tests.
test('polish: Enter during IME composition on message edit does NOT save (R2-ime-edit-half-saves)', async ({
  page,
  request,
}) => {
  const stamp = Date.now() + 108;
  const slug = `polie-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polie-${stamp}@qufox.dev`, username: `polie${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, token, {
    name: 'IMEEdit',
    slug,
    channels: ['general'],
  });
  const msgId = await apiSendMessage(request, token, workspaceId, channelIds.general!, 'editable');

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polie-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  const row = page.getByTestId(`msg-${msgId}`);
  await expect(row).toBeVisible();
  await row.hover();
  // DS-parity: edit/delete moved under the ⋯ more menu.
  await page.getByTestId(`msg-more-btn-${msgId}`).click();
  await page.getByTestId(`msg-edit-btn-${msgId}`).click();
  const editInput = page.getByTestId(`msg-edit-${msgId}`);
  await expect(editInput).toBeVisible();

  let patchCalls = 0;
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && /\/messages\/[^/]+(\?|$)/.test(req.url())) {
      patchCalls += 1;
    }
  });

  await composingEnter(editInput, 'editable하');
  await page.waitForTimeout(400);
  expect(patchCalls).toBe(0);
  await expect(editInput).toHaveValue('editable하');

  await editInput.dispatchEvent('compositionend', { bubbles: true, data: 'editable하' });
  await page.keyboard.press('Enter');
  await expect.poll(() => patchCalls).toBe(1);
});

// Reviewer R2 second discovery: Ctrl+K command palette input — same
// Enter-during-composition bug. Committing a Korean search term used
// to fire the first filtered action. The negative half (Enter mid-
// composition) is the regression we guard; the positive half is
// asserted immediately after by ending composition + pressing Enter
// on a concrete channel match and checking the URL transitions.
test('polish: Enter during IME composition in Ctrl+K palette does NOT run (R2-ime-palette-half-runs)', async ({
  page,
  request,
}) => {
  const stamp = Date.now() + 216;
  const slug = `polip-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polip-${stamp}@qufox.dev`, username: `polip${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await bootstrapWorkspace(request, token, {
    name: 'IMEPal',
    slug,
    channels: ['general', 'random'],
  });

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polip-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/general`));

  // Open palette.
  await page.locator('body').click();
  await page.keyboard.press('Control+k');
  const input = page.getByTestId('quick-switcher-input');
  await expect(input).toBeVisible();

  // Dispatch a composition; Enter mid-composition must not dismiss
  // the palette or navigate.
  const beforeUrl = page.url();
  await composingEnter(input, '하');
  await expect(input).toHaveValue('하');
  await expect(page).toHaveURL(beforeUrl);
  await input.dispatchEvent('compositionend', { bubbles: true, data: '하' });

  // Also exercise Enter with an actionable match: a no-results query
  // alone would not expose a missing composition guard.
  await input.fill('random');
  await expect(page.getByTestId('quick-switcher-item-0')).toContainText('random');
  await composingEnter(input, 'random');
  await page.waitForTimeout(400);
  expect(page.url()).toBe(beforeUrl);
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('random');

  await input.dispatchEvent('compositionend', { bubbles: true, data: 'random' });
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/random`));
});
