import { test, expect } from '@playwright/test';
import {
  bootstrapWorkspace,
  inviteAndJoin,
  signupToken,
  apiSendMessage,
  API,
  ORIGIN,
} from '../mobile/_helpers';
import { openChannel } from '../messages/_desktop';

test.setTimeout(120_000);

/**
 * S22 (review #1, FR-RS-05): 뮤트 억제 회귀 가드.
 *
 * 뮤트한 채널은 일반 미읽음(`data-unread`)을 억제하되, 본인을 향한 멘션은
 * 그대로 뱃지로 노출해야 한다(뮤트는 미읽음 표시만 억제, 멘션은 유지).
 *
 *  - member 가 #general 을 무기한 뮤트한다(POST /me/mutes/channels/:id).
 *  - member 는 #offtopic 을 보고 있어 #general 은 비활성.
 *  - owner 가 #general 에 일반 메시지 → #general 행은 `data-unread=false` 유지.
 *  - owner 가 member 를 @멘션 → 멘션 숫자 뱃지(unread-pill-mention)는 노출.
 */
test('muted channel suppresses unread but still surfaces mention badge', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `mute-${stamp.toString(36)}`;
  const memberUsername = `mumem${stamp}`;
  const memberEmail = `mu-mem-${stamp}@qufox.dev`;
  const ownerToken = await signupToken(request, `mu-own-${stamp}@qufox.dev`, `muown${stamp}`);
  const memberToken = await signupToken(request, memberEmail, memberUsername);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, ownerToken, {
    name: 'mute E2E',
    slug,
    channels: ['general', 'offtopic'],
  });
  await inviteAndJoin(request, ownerToken, workspaceId, memberToken);
  const generalId = channelIds.general!;

  // Member mutes #general indefinitely (until = null).
  const muteRes = await request.post(`${API}/me/mutes/channels/${generalId}`, {
    headers: { authorization: `Bearer ${memberToken}`, origin: ORIGIN },
    data: {},
  });
  if (!muteRes.ok()) throw new Error(`mute failed: ${muteRes.status()} ${await muteRes.text()}`);

  await openChannel(page, memberEmail, slug, 'offtopic');
  await page.waitForSelector('[data-testid=channel-general]');

  const generalRow = page.locator('[data-testid=channel-general]');
  // Sanity: starts non-unread.
  await expect(generalRow).toHaveAttribute('data-unread', 'false');

  // Owner posts a plain (non-mention) message to the muted #general.
  await apiSendMessage(request, ownerToken, workspaceId, generalId, 'muted noise');

  // FR-RS-05: muted channel must NOT flip into unread. Give WS time to
  // arrive then assert the row stays non-unread.
  await page.waitForTimeout(3_000);
  await expect(generalRow).toHaveAttribute('data-unread', 'false');

  // But a direct mention still surfaces the mention badge.
  await apiSendMessage(
    request,
    ownerToken,
    workspaceId,
    generalId,
    `@${memberUsername} you are pinged`,
  );
  const mentionBadge = page.locator(
    '[data-testid=channel-general] [data-testid=unread-pill-mention].qf-badge--count',
  );
  await expect(mentionBadge).toBeVisible({ timeout: 10_000 });
  await expect(mentionBadge).toHaveText(/\d/);
  // The row itself stays unread-suppressed even with a mention pending.
  await expect(generalRow).toHaveAttribute('data-unread', 'false');
});
