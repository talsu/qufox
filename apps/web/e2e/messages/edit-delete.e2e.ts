import { apiSendMessage } from '../mobile/_helpers';
import { createMessageChannel, sendMessage } from './_desktop';
import { test, expect } from '@playwright/test';

test.setTimeout(60_000);
test('edit own message → shows (edited); delete → placeholder', async ({ page, request }) => {
  const stamp = Date.now();
  const slug = `ms-ed-${stamp.toString(36)}`;
  const email = `msed-${stamp}@qufox.dev`;
  const username = `msed${stamp}`;

  const { token, workspaceId, channelId } = await createMessageChannel(page, request, {
    email,
    username,
    slug,
    name: 'Edit',
    channel: `ed-${stamp.toString(36).slice(-5)}`,
  });
  const idPart = await sendMessage(page, 'first draft');
  expect(idPart).toBeTruthy();

  // FR-MSG-09: only roots with replies leave a placeholder after deletion.
  await apiSendMessage(request, token, workspaceId, channelId, 'child reply', {
    parentMessageId: idPart,
  });
  await expect(page.getByTestId(`thread-open-${idPart}`)).toBeVisible();

  // Edit + delete live under the unified "⋯" more menu (DS parity).
  await page.getByTestId(`msg-${idPart}`).hover();
  await page.getByTestId(`msg-more-btn-${idPart}`).click();
  await page.getByTestId(`msg-edit-btn-${idPart}`).click();
  await page.getByTestId(`msg-edit-${idPart}`).fill('final version');
  await page.getByTestId(`msg-edit-save-${idPart}`).click();
  await expect(page.getByTestId(`msg-edited-${idPart}`)).toBeVisible();
  await expect(page.getByText('final version')).toBeVisible();
  // Saving remounts the toolbar; dismiss a restored menu before reopening it.
  if (await page.getByTestId(`msg-delete-${idPart}`).isVisible()) {
    await page.keyboard.press('Escape');
  }

  await page.getByTestId(`msg-${idPart}`).hover();
  await page.getByTestId(`msg-more-btn-${idPart}`).click();
  await page.getByTestId(`msg-delete-${idPart}`).click();
  await expect(page.getByTestId(`msg-deleted-${idPart}`)).toBeVisible();
});
