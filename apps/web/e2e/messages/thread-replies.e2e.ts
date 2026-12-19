import { apiSendMessage } from '../mobile/_helpers';
import { createMessageChannel, sendMessage } from './_desktop';
import { test, expect } from '@playwright/test';

/**
 * Task-014-C: thread happy path. One user posts a root, opens the
 * thread panel, replies, sees the count badge update. The side panel
 * stays in sync through the WS echo.
 */
test.setTimeout(60_000);
test('post root → open thread → reply → count bumps on the root', async ({ page, request }) => {
  const stamp = Date.now();
  const slug = `th-${stamp.toString(36)}`;
  const email = `th-${stamp}@qufox.dev`;
  const username = `th${stamp}`;

  const { token, workspaceId, channelId } = await createMessageChannel(page, request, {
    email,
    username,
    slug,
    name: 'Threads',
    channel: `th-${stamp.toString(36).slice(-5)}`,
  });
  const rootId = await sendMessage(page, 'start a thread');
  expect(rootId).toBeTruthy();

  // Post a reply via API so the E2E doesn't depend on the thread open
  // button being present before any reply exists. After the reply,
  // the root message's thread summary row appears.
  await apiSendMessage(request, token, workspaceId, channelId, 'first reply via api', {
    parentMessageId: rootId,
  });
  // Count badge appears within a couple seconds (WS echo).
  await expect(page.getByTestId(`thread-open-${rootId}`)).toBeVisible();

  // Open the thread panel and send a reply from the UI.
  await page.getByTestId(`thread-open-${rootId}`).click();
  await expect(page.getByTestId('thread-panel')).toBeVisible();
  await expect(page.getByTestId('thread-body')).toContainText('first reply via api');
  await page.getByTestId('thread-input').fill('from the panel');
  await page.getByTestId('thread-input').press('Enter');
  await expect(page.getByText('from the panel')).toBeVisible();

  await expect(page.getByTestId(`thread-open-${rootId}`)).toHaveAccessibleName(/2개 답글 보기/);

  // Close the panel via the X button.
  await page.getByTestId('thread-close').click();
  await expect(page.getByTestId('thread-panel')).toHaveCount(0);
});
