import { test, expect } from '@playwright/test';
import { bootstrapWorkspace, inviteAndJoin, signupToken } from '../mobile/_helpers';
import { openChannel } from './_desktop';

test.setTimeout(90_000);
test('typing indicator: A types → B sees qf-typing with A; stop → clears (task-018-F)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `typing-${stamp.toString(36)}`;
  const ownerEmail = `owner-${stamp}@qufox.dev`;
  const peerEmail = `peer-${stamp}@qufox.dev`;
  const ownerToken = await signupToken(request, ownerEmail, `owner${stamp}`);
  const peerToken = await signupToken(request, peerEmail, `peer${stamp}`);
  const { workspaceId } = await bootstrapWorkspace(request, ownerToken, {
    name: 'Typing',
    slug,
    channels: ['general'],
  });
  await inviteAndJoin(request, ownerToken, workspaceId, peerToken);
  const pageA = await browser.newPage();
  const pageB = await browser.newPage();
  await openChannel(pageA, ownerEmail, slug);
  await openChannel(pageB, peerEmail, slug);

  await pageA.getByTestId('msg-input').fill('typing away…');

  const indicator = pageB.locator('.qf-typing');
  await expect(indicator).toContainText(`owner${stamp}`, { timeout: 4000 });

  await pageA.getByTestId('msg-input').fill('');
  await expect(indicator).toHaveCount(0, { timeout: 8000 });
  await pageA.close();
  await pageB.close();
});
