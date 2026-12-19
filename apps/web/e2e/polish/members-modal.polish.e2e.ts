import { ORIGIN, PW, bootstrapWorkspace, inviteAndJoin } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

/**
 * Task-022 polish harness — members modal.
 *
 * Asserts:
 *  1. Opens from workspace dropdown "멤버 관리".
 *  2. Modal shows current members.
 *  3. ESC closes modal.
 *  4. Clicking the workspace header re-opens after close.
 *  5. Modal's member rows are keyboard-reachable (focus + tab).
 */
test.setTimeout(60_000);
test('polish: members modal open/close + keyboard nav (R4-members-modal)', async ({
  page,
  request,
}) => {
  const stamp = `${Date.now().toString(36)}x${test.info().workerIndex}`;
  const slug = `polmm-${stamp}`;
  const owner = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polmm-o-${stamp}@qufox.dev`, username: `polmmo${stamp}`, password: PW },
  });
  const ownerToken = (await owner.json()).accessToken as string;
  const ownerUsername = `polmmo${stamp}`;
  const { workspaceId } = await bootstrapWorkspace(request, ownerToken, {
    name: 'MembersModal',
    slug,
    channels: ['general'],
  });
  // Invite a peer so the modal has at least 2 rows.
  const peer = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polmm-p-${stamp}@qufox.dev`, username: `polmmp${stamp}`, password: PW },
  });
  const peerToken = (await peer.json()).accessToken as string;
  await inviteAndJoin(request, ownerToken, workspaceId, peerToken);

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polmm-o-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));

  // Open via workspace header dropdown.
  await page.getByTestId('ws-header-trigger').click();
  await page.getByTestId('ws-open-members').click();

  const modalList = page.getByTestId('ws-members-modal-list');
  await expect(modalList).toBeVisible();
  const ownerRow = page.getByTestId(`ws-member-${ownerUsername}`);
  await expect(ownerRow).toBeVisible();
  await expect(page.getByTestId(`ws-member-polmmp${stamp}`)).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText(ownerUsername);

  // ESC closes.
  await page.keyboard.press('Escape');
  await expect(modalList).toHaveCount(0);

  // The dialog is stacked above the workspace menu. Close that layer too
  // before reopening from the header, not from a stale menu item.
  if (await page.getByTestId('ws-open-members').isVisible()) await page.keyboard.press('Escape');
  await expect(page.getByTestId('ws-header-trigger')).toHaveAttribute('aria-expanded', 'false');

  // Let the closing focus scope restore focus before a fresh pointer-down.
  const trigger = page.getByTestId('ws-header-trigger');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('ws-open-members')).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByTestId('ws-open-members').click();
  await expect(page.getByTestId('ws-members-modal-list')).toBeVisible();

  // Keyboard reach: tab through the modal at least once without focus
  // escaping the modal container (Radix Dialog's focus trap).
  await page.keyboard.press('Tab');
  await expect(page.getByRole('dialog').locator(':focus')).toHaveCount(1);
  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
  expect(['BUTTON', 'SELECT', 'INPUT']).toContain(activeTag);
});
