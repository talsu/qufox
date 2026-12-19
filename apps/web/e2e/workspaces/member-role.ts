import { expect, type Page } from '@playwright/test';

export async function expectMyRole(page: Page, username: string, role: 'OWNER' | 'MEMBER') {
  await page.getByTestId('ws-header-trigger').click();
  await page.getByTestId('ws-open-members').click();
  await expect(page.getByTestId(`ws-role-${username}`)).toHaveText(role);
  await page.getByRole('dialog').getByTestId('dialog-close').click();
  await expect(page.getByTestId('ws-members-modal-list')).toBeHidden();
  // The menu stays open behind the members dialog.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ws-open-members')).toBeHidden();
}
