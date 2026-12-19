// Run only on the open localhost test stack, before enabling the closed beta gate.
import { randomUUID } from 'node:crypto';
const id = randomUUID().slice(0, 12).replaceAll('-', '');
const email = `seed-${id}@example.invalid`;
async function post(path, data, token) {
  const res = await fetch(`http://127.0.0.1:43001${path}`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:45173',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`Local beta fixture ${path}: ${res.status}`);
  return res.json();
}
const { accessToken } = await post('/auth/signup', {
  email,
  username: `seed${id}`,
  password: randomUUID() + 'Z!5',
});
await post('/auth/test-hooks/verify-email', { email });
const ws = await post('/workspaces', { slug: `seed-${id}`, name: 'Beta fixture' }, accessToken);
const { invite } = await post(`/workspaces/${ws.id}/invites`, { maxUses: 1 }, accessToken);
if (!invite?.code) throw new Error('No beta fixture code');
process.stdout.write(invite.code);
