import { test, expect } from '@playwright/test';
import { dmUser, openDm, sendDm } from './dm-fixture';
import { API } from '../mobile/_helpers';

test.setTimeout(90_000);

/**
 * task-028 polish harness: DM channels must receive realtime
 * message append events the same way regular channels do. Here we
 * send via one user and confirm the channel-scoped list endpoint
 * reflects the message for the other.
 */
test('DM channel gets message append via channel-scoped list endpoint (parity with regular channels)', async ({
  request,
}) => {
  const stamp = Date.now();
  const a = await dmUser(request, `dmrta${stamp}`);
  const b = await dmUser(request, `dmrtb${stamp}`);
  const dmCh = await openDm(request, a, b);
  const id = await sendDm(request, a, dmCh, 'rt parity');

  // B should see the message in the channel's list.
  const hist = await request.get(`${API}/me/dms/${dmCh}/messages?limit=10`, {
    headers: b.headers,
  });
  expect(hist.ok()).toBeTruthy();
  const body = (await hist.json()) as { items: Array<{ content: string | null }> };
  expect(body.items).toContainEqual(expect.objectContaining({ id, content: 'rt parity' }));
});
