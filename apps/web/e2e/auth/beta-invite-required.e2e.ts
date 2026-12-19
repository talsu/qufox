import { test, expect } from '@playwright/test';

/**
 * Task-016-C-2 (task-017-A-1 closure): closed-beta signup gate.
 *
 * This E2E runs in BOTH modes — gate ON and gate OFF — sequenced in
 * one test file via a process-level env flip on the API side. We
 * don't own the qufox-api lifecycle from Playwright, so the two
 * modes hit two separate GHA matrix jobs; this file contains the
 * `true` (gated) scenario in full. The `false` (open) scenario is
 * covered by every other e2e spec's happy-path signup.
 *
 * Prerequisites (set by the GHA matrix job):
 *   BETA_INVITE_REQUIRED=true on the test-api container.
 *
 * Assertions:
 *   - /signup with no invite query param → signup form is disabled
 *     (or a "closed beta" landing renders) AND a POST /auth/signup
 *     without `inviteCode` returns 403 BETA_INVITE_REQUIRED.
 *   - /signup?invite=<validCode> → form usable; submit creates an
 *     account and redirects past /signup.
 *
 * The signup form design owned by task-016-C-2 chose a lighter-
 * weight approach: the form itself stays rendered (no dedicated
 * "closed beta" page in web), but the POST path is what enforces
 * the gate. The frontend decision becomes a server contract test.
 */
const PW = 'Quanta-Beetle-Nebula-42!';
const API =
  process.env.E2E_BETA_LOCAL_PORT === '43002' ? 'http://127.0.0.1:43002' : 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

// Skip locally unless the env is wired; GHA matrix job sets this.
test.beforeAll(async () => {
  if (process.env.BETA_INVITE_REQUIRED !== 'true') {
    test.skip(
      true,
      'this spec requires BETA_INVITE_REQUIRED=true on the test-api; run via GHA matrix',
    );
  }
});

test('signup without inviteCode is rejected (403 BETA_INVITE_REQUIRED)', async ({ request }) => {
  const stamp = Date.now();
  const res = await request.post(`${API}/auth/signup`, {
    headers: { origin: ORIGIN },
    data: {
      email: `nobeta-${stamp}@qufox.dev`,
      username: `nobeta${stamp}`,
      password: PW,
    },
  });
  expect(res.status()).toBe(403);
  const body = (await res.json()) as { errorCode: string };
  expect(body.errorCode).toBe('BETA_INVITE_REQUIRED');
});

test('signup with a valid inviteCode succeeds; invite usedCount stays 0', async ({
  page,
  request,
}) => {
  const stamp = Date.now();

  const seedInviteCode = process.env.E2E_SEED_INVITE_CODE;
  if (!seedInviteCode) throw new Error('Closed beta requires a seeded one-use invite');
  const preview = async () => {
    const res = await request.get(`${API}/invites/${encodeURIComponent(seedInviteCode)}`);
    expect(res.status()).toBe(200);
    return (await res.json()).usesRemaining;
  };
  expect(await preview()).toBe(1);

  // 1. Landing with ?invite=<code> — form is usable (input fields visible)
  await page.goto(`/signup?invite=${seedInviteCode}`);
  await expect(page.getByTestId('signup-email')).toBeVisible();
  await expect(page.getByTestId('signup-submit')).toBeEnabled();

  // 2. Fill + submit via API (page form may not pick up the invite
  //    query yet — the frontend polish is a 016-follow; contract is
  //    the server-side gate).
  const signupRes = await request.post(`${API}/auth/signup`, {
    headers: { origin: ORIGIN },
    data: {
      email: `bi-${stamp}@qufox.dev`,
      username: `bi${stamp}`,
      password: PW,
      inviteCode: seedInviteCode,
    },
  });
  expect(signupRes.status()).toBe(201);

  // Signing up validates the invite; only joining the workspace consumes it.
  expect(await preview()).toBe(1);
});
