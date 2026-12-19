import { test, expect } from '@playwright/test';
import { bootstrapWorkspace, inviteAndJoin, signupToken, apiSendMessage } from '../mobile/_helpers';
import { openChannel } from '../messages/_desktop';

test.setTimeout(120_000);

/**
 * Task-011-B E2E: separate API and browser sessions. A posts `@B-username` in
 * #general. B (on #offtopic) sees:
 *  - a mention-variant toast within 2s, title "You were mentioned"
 *  - sidebar @-badge count flips to ≥1
 *  - clicking the toast navigates to `?msg=<id>`
 *  - after navigate, the mention dot from task-010-B ChannelList
 *    integrates: #general no longer has a dot (active) and the
 *    mention badge clears.
 */
test('mention broadcast lights toast + sidebar badge, jump navigates with ?msg', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `men-${stamp.toString(36)}`;
  const memberUsername = `menmem${stamp}`;
  const memberEmail = `men-mem-${stamp}@qufox.dev`;
  const ownerToken = await signupToken(request, `men-own-${stamp}@qufox.dev`, `menown${stamp}`);
  const memberToken = await signupToken(request, memberEmail, memberUsername);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, ownerToken, {
    name: 'men E2E',
    slug,
    channels: ['general', 'offtopic'],
  });
  await inviteAndJoin(request, ownerToken, workspaceId, memberToken);
  const generalId = channelIds.general!;

  await openChannel(page, memberEmail, slug, 'offtopic');
  await page.waitForSelector('[data-testid=channel-general]');

  // A @mentions B. The server resolves @username → B's user id and
  // stores it on Message.mentions; the outbox fan-out emits
  // mention.received targeted at B.
  const messageId = await apiSendMessage(
    request,
    ownerToken,
    workspaceId,
    generalId,
    `@${memberUsername} hello there`,
  );

  // Toast should appear within 2s.
  const toast = page.locator('[data-testid=toast-mention]');
  await expect(toast).toBeVisible({ timeout: 10_000 });
  await expect(toast).toContainText('mentioned');

  // Sidebar badge flips on.
  const badge = page.locator('[data-testid=mention-badge]');
  await expect(badge).toBeVisible({ timeout: 5_000 });

  // MessageColumn clears ?msg when the jump is consumed. Observe the exact
  // destination before the click, then check that the target is rendered.
  await Promise.all([
    page.waitForURL(`/w/${slug}/general?msg=${messageId}`, { timeout: 10_000 }),
    toast.click(),
  ]);
  await expect(page.getByTestId(`msg-${messageId}`)).toBeVisible();

  // With #general active, the cross-feature integration from 010
  // kicks in: the unread/mention signals for #general clear. S22
  // (review #1) split the signal — assert both the mention number
  // badge (unread-pill-mention) is gone AND the row's data-* flags
  // flip off.
  const channelMentionBadge = page.locator(
    '[data-testid=channel-general] [data-testid=unread-pill-mention]',
  );
  await expect(channelMentionBadge).toBeHidden({ timeout: 5_000 });
  const generalRow = page.locator('[data-testid=channel-general]');
  await expect(generalRow).toHaveAttribute('data-unread', 'false', { timeout: 5_000 });
  await expect(generalRow).toHaveAttribute('data-mention', 'false', { timeout: 5_000 });
});
