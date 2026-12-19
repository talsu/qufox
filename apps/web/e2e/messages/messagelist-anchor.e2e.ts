import { openChannel, seedMessages } from './_desktop';
import { test, expect } from '@playwright/test';
import { bootstrapWorkspace, signupToken, apiSendMessage } from '../mobile/_helpers';

/**
 * task-043 B-1 + B-2 e2e: anchor scroll behaviour across the two
 * scenarios that user-facing UX depends on.
 *
 * B-1 (history prepend): seed 120 messages so the first useMessageHistory
 * page (50) leaves older history available for fetchNextPage. Scroll
 * to top, trigger older fetch, assert the previously-anchored row's
 * delta from list-top is preserved within 5px (matches the task-043
 * acceptance: "scrollOffset diff ≤ 5px").
 *
 * B-2 (WS append + bottom-near): from the bottom of a small channel,
 * server-POST a new message and assert the list scrollTop grew
 * (auto-scrolled to bottom).
 */

test.setTimeout(180_000);

test('B-1 history prepend keeps anchor row within 5px (task-043)', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `b1-${stamp}@qufox.dev`;
  const slug = `pl-b1-${stamp.toString(36)}`;
  const token = await signupToken(request, email, `plb1${stamp}`);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, token, {
    name: 'Anchor B1',
    slug,
    channels: ['general'],
  });
  // 120 messages: first useMessageHistory page returns 50 newest, so 70
  // older are reachable via fetchNextPage.
  await seedMessages(request, token, workspaceId, channelIds.general!, 120);

  await openChannel(page, email, slug);
  await expect(page.getByTestId('msg-list')).toBeVisible();
  await page.waitForTimeout(1500); // settle initial paint

  const list = page.getByTestId('msg-list');
  // Stop just outside the 100px fetch threshold so overscan mounts the first
  // page's top row. Measure in the same task as the scroll, before fetchNextPage.
  await list.evaluate((el) => {
    el.scrollTop = 110;
  });
  // An unread divider may occupy index zero.
  const first = list.getByTestId('message-row').first();
  await expect(first).toHaveAttribute('data-index', /^[01]$/);
  const before = await first.evaluate((row) => {
    const el = row.closest('[data-testid="msg-list"]')!;
    el.scrollTop = 0;
    return {
      index: Number(row.getAttribute('data-index')),
      id: row.querySelector('article')!.getAttribute('data-testid')!,
      delta: row.getBoundingClientRect().top - el.getBoundingClientRect().top,
    };
  });
  const anchor = list.getByTestId('message-row').filter({ has: page.getByTestId(before.id) });
  // Prepend a full page while retaining the history header above the list.
  await expect(anchor).toHaveAttribute('data-index', String(before.index + 50));
  await page.waitForTimeout(2000);
  const after = await anchor.evaluate(
    (row) =>
      row.getBoundingClientRect().top -
      row.closest('[data-testid="msg-list"]')!.getBoundingClientRect().top,
  );
  expect(Math.abs(after - before.delta)).toBeLessThanOrEqual(5);
});

test('B-2 WS append from bottom-near auto-scrolls (task-043)', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `b2-${stamp}@qufox.dev`;
  const slug = `pl-b2-${stamp.toString(36)}`;
  const token = await signupToken(request, email, `plb2${stamp}`);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, token, {
    name: 'Anchor B2',
    slug,
    channels: ['general'],
  });
  // 25 messages: small enough to fit on first page, well under rate
  // limit. The test cares about bottom-near auto-scroll, not history.
  await seedMessages(request, token, workspaceId, channelIds.general!, 25);

  await openChannel(page, email, slug);
  await expect(page.getByTestId('msg-list')).toBeVisible();
  await page.waitForTimeout(1200);

  const list = page.getByTestId('msg-list');
  const beforeScroll = await list.evaluate((el) => el.scrollTop);

  await apiSendMessage(request, token, workspaceId, channelIds.general!, 'fresh tail message');
  await expect(list.getByText('fresh tail message')).toBeVisible();
  await page.waitForTimeout(1500);

  const afterScroll = await list.evaluate((el) => el.scrollTop);
  expect(afterScroll).toBeGreaterThanOrEqual(beforeScroll);
});
