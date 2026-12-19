import { ORIGIN, PW, bootstrapWorkspace } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect, type Page } from '@playwright/test';

/**
 * Task-022 polish harness — composer file upload.
 *
 * Asserts:
 *  1. Picking a file via the + menu → attachment chip appears in
 *     composer above the input.
 *  2. Chip has a remove button (✕ icon).
 *  3. Remove → chip disappears, no attachment sent on next message.
 *  4. The "🎙 음성 메모" placeholder menu item is disabled.
 *
 * Does NOT drive a successful upload end-to-end because the MinIO
 * presign layer is stubbed via Playwright request intercept — the
 * upload flow itself is exercised in upload-message-attachment.e2e.ts;
 * here we assert the *UI chrome* reacts correctly even if the real
 * S3 PUT fails.
 */
async function stubUpload(page: Page, failFirst = false): Promise<() => number> {
  let attempts = 0;
  const url = `${ORIGIN}/__stub_put__`;
  await page.route(url, (route) => route.fulfill({ status: 200, body: 'ok' }));
  await page.route('**/attachments/upload-url', (route) => {
    attempts += 1;
    if (failFirst && attempts === 1) return route.fulfill({ status: 500, body: 'stub failure' });
    return route.fulfill({
      json: {
        sessions: [
          {
            sessionId: crypto.randomUUID(),
            storageKey: 'stub/key',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            upload: { method: 'PUT', url, fields: {} },
          },
        ],
      },
    });
  });
  return () => attempts;
}

test.setTimeout(60_000);
test('polish: composer + menu file pick renders chip + removable (R4-composer-upload)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `polcu-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polcu-${stamp}@qufox.dev`, username: `polcu${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await bootstrapWorkspace(request, token, { name: 'ComposerUpload', slug, channels: ['general'] });

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polcu-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  // + menu opens upward.
  await page.getByTestId('composer-plus').click();
  const attachItem = page.getByTestId('composer-attach-file');
  await expect(attachItem).toBeVisible();

  await expect(page.getByRole('menuitem', { name: /음성 메모/ })).toBeDisabled();
  await stubUpload(page);

  // Drive the actual menu item and its file chooser.
  const chooser = page.waitForEvent('filechooser');
  await attachItem.click();
  const fileChooser = await chooser;
  await fileChooser.setFiles({
    name: 'polish.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG header
  });

  if (await attachItem.isVisible()) await page.keyboard.press('Escape');
  await expect(attachItem).toBeHidden();

  // Chip should appear.
  const pending = page.getByTestId('attachment-tray');
  await expect(pending).toBeVisible({ timeout: 5_000 });
  const chip = pending.locator('li').first();
  await expect(chip).toContainText('polish.png');

  // Remove button inside the chip.
  await expect(chip).toHaveAttribute('data-status', 'ready');
  const remove = chip.locator('[data-testid^="tray-remove-"]');
  await expect(remove).toHaveAttribute('aria-label', 'polish.png 첨부 제거');
  await remove.click();
  await expect(pending).toHaveCount(0);
  const sent = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith('/messages'),
  );
  const input = page.getByTestId('msg-input');
  await input.fill('without attachment');
  await input.press('Enter');
  const payload = (await sent).postDataJSON() as { attachmentIds?: string[] };
  expect(payload.attachmentIds ?? []).toHaveLength(0);
  await expect(page.getByTestId('msg-list')).toContainText('without attachment');
});

test('polish: upload failure leaves a retryable chip, not silent drop (R4-composer-upload-error-state)', async ({
  page,
  request,
}) => {
  const stamp = Date.now() + 1;
  const slug = `polcue-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `polcue-${stamp}@qufox.dev`, username: `polcue${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await bootstrapWorkspace(request, token, { name: 'UploadErr', slug, channels: ['general'] });

  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(`polcue-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
  await page.getByTestId('channel-general').click();

  const attempts = await stubUpload(page, true);

  await page.getByTestId('composer-file-input').setInputFiles({
    name: 'boom.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  });

  // Failed chip should appear (data-status=failed) with retry button.
  const jobRow = page.locator('[data-testid^="tray-card-"]').first();
  await expect(jobRow).toBeVisible({ timeout: 5_000 });
  await expect(jobRow).toHaveAttribute('data-status', 'failed');
  const retryBtn = jobRow.locator('[data-testid^="tray-retry-"]');
  await expect(retryBtn).toBeVisible();

  // The same card must reach ready after an explicit retry.
  expect(attempts()).toBe(1);
  await retryBtn.click();
  await expect(jobRow).toHaveAttribute('data-status', 'ready');
  await expect(jobRow).toContainText('boom.png');
  expect(attempts()).toBe(2);
});
