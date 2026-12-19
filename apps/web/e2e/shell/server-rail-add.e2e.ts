import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);
test('server rail + opens the desktop dialog and navigates to /w/new on mobile (task-018-E)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `rail-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `rail-${stamp}@qufox.dev`, username: `rail${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'Rail', slug },
  });

  await loginDesktop(page, `rail-${stamp}@qufox.dev`, slug);

  const addBtn = page.getByTestId('ws-nav-new');
  await expect(addBtn).toHaveAttribute('aria-label', '워크스페이스 추가');
  await addBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('ws-name')).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/general$`));
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('mobile-topbar-menu').click();
  await page.getByTestId('mobile-rail-new-ws').click();
  await expect(page).toHaveURL(/\/w\/new$/);
});
