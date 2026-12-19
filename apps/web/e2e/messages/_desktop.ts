import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { apiSendMessage, API, ORIGIN, PW } from '../mobile/_helpers';

// CI uses the API origin directly; local Vite proxies the same paths under /api.
async function waitForApi(page: Page, method: 'GET' | 'POST', path: RegExp) {
  const response = await page.waitForResponse(
    (r) => r.request().method() === method && path.test(new URL(r.url()).pathname),
  );
  expect(response.ok(), `${method} ${response.url()} returned ${response.status()}`).toBe(true);
}

// The desktop shell mounts BottomBar after the workspace query, not at auth success.
async function enterHome(page: Page, submit: () => Promise<void>) {
  await Promise.all([waitForApi(page, 'GET', /\/workspaces$/), submit()]);
}

export async function goToChannel(page: Page, slug: string, channel: string) {
  await Promise.all([
    waitForApi(page, 'GET', /\/channels\/[^/]+\/messages$/),
    page.goto(`/w/${slug}/${channel}`),
  ]);
  await expect(page).toHaveURL(`/w/${slug}/${channel}`);
  await expect(page.getByTestId('msg-input')).toBeVisible();
}

export async function openChannel(page: Page, email: string, slug: string, channel = 'general') {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(PW);
  await enterHome(page, () => page.getByTestId('login-submit').click());
  await expect(page.getByTestId('home-username')).toBeVisible();
  await goToChannel(page, slug, channel);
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
  await enterHome(page, () => verified.click());
  await expect(page.getByTestId('home-username')).toHaveText(username);
}

export async function acceptInvite(page: Page, code: string, slug: string) {
  await page.goto(`/invite/${code}`);
  await page.getByTestId('invite-accept').click();
  await expect(page).toHaveURL(`/w/${slug}`);
  // Finish general's history before navigating away so it cannot satisfy the
  // next channel's history wait.
  await Promise.all([
    waitForApi(page, 'GET', /\/channels\/[^/]+\/messages$/),
    page.getByTestId('channel-general').click(),
  ]);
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

// Same-channel bursts hit the CI transaction deadline across workers. Keep
// one write in flight per fixture, including all 1000 virtualization messages.
export async function seedMessages(
  request: APIRequestContext,
  token: string,
  workspaceId: string,
  channelId: string,
  count: number,
  prefix = 'm',
) {
  for (let i = 0; i < count; i++) {
    await apiSendMessage(
      request,
      token,
      workspaceId,
      channelId,
      `${prefix} #${String(i).padStart(4, '0')}`,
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
  await Promise.all([
    waitForApi(page, 'POST', /\/workspaces$/),
    page.getByTestId('ws-create-submit').click(),
  ]);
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
  await goToChannel(page, slug, channel);
  return { token, workspaceId: workspace.id, channelId };
}
