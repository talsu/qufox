import { inviteAndJoin } from '../mobile/_helpers';
import { becomeFriends } from './_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

test('dm create flow: A searches B, starts DM, sends message, B receives', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `dm-${stamp.toString(36)}`;
  const aEmail = `dm-a-${stamp}@qufox.dev`;
  const bEmail = `dm-b-${stamp}@qufox.dev`;
  const aUser = `dma${stamp}`;
  const bUser = `dmb${stamp}`;

  const a = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: aEmail, username: aUser, password: PW },
  });
  const aToken = ((await a.json()) as { accessToken: string }).accessToken;
  const b = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: bEmail, username: bUser, password: PW },
  });
  const bBody = (await b.json()) as { accessToken: string; user: { id: string } };

  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${aToken}`, origin: ORIGIN },
    data: { name: 'DMW', slug },
  });
  await expect(ws).toBeOK();
  const wsId = ((await ws.json()) as { id: string }).id;
  await inviteAndJoin(request, aToken, wsId, bBody.accessToken);
  await becomeFriends(request, aToken, bBody.accessToken, bUser);

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(aEmail);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(aUser);

  await page.goto(`/w/${slug}/dm`);
  await expect(page.getByTestId('dm-shell-root')).toBeVisible();
  await page.getByTestId('dm-new-trigger').click();
  await page.getByTestId('dm-new-filter').fill(bUser);
  await page.getByTestId(`dm-new-candidate-${bUser}`).click();
  await page.getByTestId('dm-new-submit').click();
  await expect(page).toHaveURL(new RegExp(`/dm/${bBody.user.id}$`));

  await page.getByTestId('msg-input').fill('hello dm');
  await page.getByTestId('msg-input').press('Enter');
  await expect(page.getByTestId(`msg-column-${bUser}`).getByText('hello dm')).toBeVisible();
  await expect
    .poll(async () => {
      const list = await request.get(`${API}/me/dms`, {
        headers: { authorization: `Bearer ${bBody.accessToken}`, origin: ORIGIN },
      });
      await expect(list).toBeOK();
      return (await list.json()).items;
    })
    .toContainEqual(expect.objectContaining({ lastMessagePreview: 'hello dm' }));

  await context.close();
});
