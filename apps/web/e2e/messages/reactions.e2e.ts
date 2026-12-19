import { createMessageChannel, sendMessage } from './_desktop';
import { test, expect } from '@playwright/test';

/**
 * Task-013-B: reaction happy path — post a message, open the picker,
 * pick 👍, see the pill mount with count=1 / byMe true. Click it again
 * to toggle off.
 */

test.setTimeout(60_000);
test('add → see bucket → toggle off round-trips through the server', async ({ page, request }) => {
  const stamp = Date.now();
  const slug = `rx-${stamp.toString(36)}`;
  const email = `rx-${stamp}@qufox.dev`;
  const username = `rx${stamp}`;

  await createMessageChannel(page, request, {
    email,
    username,
    slug,
    name: 'Reactions',
    channel: `rx-${stamp.toString(36).slice(-5)}`,
  });
  const idPart = await sendMessage(page, 'react to me');
  expect(idPart).toBeTruthy();
  // tempId starts with `tmp-` — the WS roundtrip replaces it. Wait for the
  // real id before clicking the reaction button so our mutation targets
  // the persisted row (ReactionBar no-ops on tmp-* ids).
  expect(idPart.startsWith('tmp-')).toBeFalsy();

  // Hover the message so the reaction + button fades in, then open picker.
  await page.getByTestId(`msg-${idPart}`).hover();
  await page.getByTestId(`msg-react-btn-${idPart}`).click();
  await page.getByTestId('emoji-pick-👍').click();

  // Pill appears with count=1 + aria-pressed=true (byMe).
  const pill = page.getByTestId('reaction-👍');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  await expect(pill).toHaveAttribute('aria-label', '👍 반응, 1명, 내가 반응함');

  // Toggle off — the pill should disappear once the server echoes count=0.
  await pill.click();
  await expect(page.getByTestId('reaction-👍')).toHaveCount(0);
});
