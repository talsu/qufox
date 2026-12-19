import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { apiSendMessage, API, ORIGIN, PW } from '../mobile/_helpers';

export async function openChannel(page: Page, email: string, slug: string, channel = 'general') {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toBeVisible();
  await page.goto(`/w/${slug}/${channel}`);
  await expect(page.getByTestId('msg-input')).toBeVisible();
}

export async function signupUI(page: Page, email: string, username: string) {
  await page.goto('/signup');
  await page.getByTestId('signup-email').fill(email);
  await page.getByTestId('signup-username').fill(username);
  await page.getByTestId('signup-password').fill(PW);
  await page.getByTestId('signup-submit').click();
  const verified = page.getByText('이미 인증했어요');
  await expect(verified).toBeVisible();
  const response = await page.request.post(`${API}/auth/test-hooks/verify-email`, {
    headers: { origin: ORIGIN },
    data: { email },
  });
  expect(response.ok()).toBe(true);
  await verified.click();
  await expect(page.getByTestId('home-username')).toHaveText(username);
}

export async function acceptInvite(page: Page, code: string, slug: string) {
  await page.goto(`/invite/${code}`);
  await page.getByTestId('invite-accept').click();
  await expect(page).toHaveURL(`/w/${slug}`);
  await page.getByTestId('channel-general').click();
  await expect(page).toHaveURL(`/w/${slug}/general`);
  await expect(page.getByTestId('msg-input')).toBeVisible();
}

export async function sendMessage(page: Page, content: string) {
  const input = page.getByTestId('msg-input');
  await input.fill(content);
  await input.press('Enter');
  // Only use a persisted row, never the optimistic tmp-* id.
  const row = page.getByTestId(/^msg-content-(?!tmp-)/).filter({ hasText: content });
  await expect(row).toBeVisible();
  return (await row.getAttribute('data-testid'))!.slice('msg-content-'.length);
}

// The isolated E2E stack allows 1000 messages per user/channel. Limit
// concurrency, not the number of fixtures, even for the virtualization test.
export async function seedMessages(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  channelId: string,
  count: number,
  prefix = 'm',
) {
  const batch = 5;
  for (let i = 0; i < count; i += batch) {
    await Promise.all(
      Array.from({ length: Math.min(batch, count - i) }, (_, offset) =>
        apiSendMessage(
          request,
          token,
          workspaceId,
          channelId,
          `${prefix} #${String(i + offset).padStart(4, '0')}`,
        ),
      ),
    );
  }
}

// Preserve UI registration and workspace creation, then seed a separate text channel.
export async function createMessageChannel(
  page: Page,
  request: APIRequestContext,
  {
    email,
    username,
    slug,
    name,
    channel,
  }: {
    email: string;
    username: string;
    slug: string;
    name: string;
    channel: string;
  },
) {
  await signupUI(page, email, username);
  await page.goto('/w/new');
  await page.getByTestId('ws-name').fill(name);
  await page.getByTestId('ws-slug').fill(slug);
  await page.getByTestId('ws-create-submit').click();
  await expect(page).toHaveURL(`/w/${slug}`);

  const login = await request.post(`${API}/auth/login`, {
    headers: { origin: ORIGIN },
    data: { email, password: PW },
  });
  expect(login.ok()).toBe(true);
  const { accessToken: token } = (await login.json()) as { accessToken: string };
  const headers = { authorization: `Bearer ${token}`, origin: ORIGIN };
  const list = await request.get(`${API}/workspaces`, { headers });
  expect(list.ok()).toBe(true);
  const { workspaces } = (await list.json()) as { workspaces: { slug: string; id: string }[] };
  const workspace = workspaces.find((w) => w.slug === slug);
  if (!workspace) throw new Error(`Workspace not found: ${slug}`);
  const created = await request.post(`${API}/workspaces/${workspace.id}/channels`, {
    headers,
    data: { name: channel, type: 'TEXT' },
  });
  expect(created.ok()).toBe(true);
  const { id: channelId } = (await created.json()) as { id: string };
  await page.goto(`/w/${slug}/${channel}`);
  return { token, workspaceId: workspace.id, channelId };
}
