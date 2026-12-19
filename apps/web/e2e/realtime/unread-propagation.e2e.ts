import { test, expect } from '@playwright/test';
import { bootstrapWorkspace, inviteAndJoin, signupToken, apiSendMessage } from '../mobile/_helpers';
import { openChannel } from '../messages/_desktop';

test.setTimeout(120_000);

/**
 * Task-010-B E2E:
 *  - owner posts a message in #general from context A;
 *  - member (in context B, viewing a different channel) sees the unread
 *    dot/pill bump in the sidebar;
 *  - member navigates into #general; the dot disappears (POST /read);
 *  - mention variant asserts the mention-coloured dot appears.
 */
test('unread dot bumps on realtime message and clears on channel open', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `unread-${stamp.toString(36)}`;
  const memberUsername = `urmem${stamp}`;
  const memberEmail = `ur-mem-${stamp}@qufox.dev`;
  const ownerToken = await signupToken(request, `ur-own-${stamp}@qufox.dev`, `urown${stamp}`);
  const memberToken = await signupToken(request, memberEmail, memberUsername);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, ownerToken, {
    name: 'unread E2E',
    slug,
    channels: ['general', 'offtopic'],
  });
  await inviteAndJoin(request, ownerToken, workspaceId, memberToken);
  const generalId = channelIds.general!;

  await openChannel(page, memberEmail, slug, 'offtopic');
  await page.waitForSelector('[data-testid=channel-general]');

  // Owner posts to #general.
  await apiSendMessage(request, ownerToken, workspaceId, generalId, 'hey everyone');

  // S22 (review #1): 일반 unread 신호가 `unread-pill` testid 에서 2계층으로
  // 바뀌었다 — 일반 미읽음은 채널 행 컨테이너의 `data-unread="true"`
  // (`qf-channel--unread` bold + 좌측 pill)로, 멘션은 별도 숫자 뱃지로 표시한다.
  // 일반 unread 는 행 자체의 data-unread 속성으로 검증한다.
  const generalRow = page.locator('[data-testid=channel-general]');
  await expect(generalRow).toHaveAttribute('data-unread', 'true', { timeout: 10_000 });

  // Opening #general clears the unread (낙관 패치 + read ack → data-unread=false).
  await page.goto(`/w/${slug}/general`);
  await expect(generalRow).toHaveAttribute('data-unread', 'false', { timeout: 5_000 });

  // Mention variant: owner @mentions the member while the member is
  // looking at #offtopic.
  await page.goto(`/w/${slug}/offtopic`);
  await page.waitForSelector('[data-testid=channel-general]');
  await apiSendMessage(request, ownerToken, workspaceId, generalId, `@${memberUsername} ping`);
  // S22 (review #1): 멘션 = 행 우측 숫자 뱃지(`qf-badge--count`,
  // testid=unread-pill-mention)에 멘션 수가 표기된다.
  const mentionBadge = page.locator(
    '[data-testid=channel-general] [data-testid=unread-pill-mention].qf-badge--count',
  );
  await expect(mentionBadge).toBeVisible({ timeout: 10_000 });
  await expect(mentionBadge).toHaveText(/\d/);
});
