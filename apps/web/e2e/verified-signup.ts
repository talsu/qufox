import type { APIRequestContext } from '@playwright/test';

// Fixture for tests whose precondition is an established, verified account.
// Never use this for tests of registration, invite restrictions or email verification.
export async function verifiedSignup(
  request: APIRequestContext,
  options: NonNullable<Parameters<APIRequestContext['post']>[1]>,
) {
  const api = 'http://localhost:43001';
  const signup = await request.post(`${api}/auth/signup`, options);
  if (!signup.ok()) throw new Error(`Account fixture signup: ${signup.status()}`);
  const email = (options.data as { email?: string })?.email;
  if (!email) throw new Error('Expected email for verified fixture');
  const verified = await request.post(`${api}/auth/test-hooks/verify-email`, {
    headers: { origin: 'http://localhost:45173' },
    data: { email },
  });
  if (!verified.ok()) throw new Error(`Account fixture verification: ${verified.status()}`);
  return signup;
}
