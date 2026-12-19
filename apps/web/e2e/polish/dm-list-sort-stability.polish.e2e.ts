import { test, expect } from '@playwright/test';
import { dmUser, openDm, sendDm } from './dm-fixture';
import { API } from '../mobile/_helpers';

test.setTimeout(60_000);

/**
 * task-028 polish harness: the DM list is sorted by last-message
 * desc (nulls last). When a fresh message arrives, the peer that
 * received it must move to the top of the ordered list.
 */
test('DM list re-orders by last-activity desc when new message arrives', async ({ request }) => {
  const stamp = Date.now();
  const me = await dmUser(request, `dmlsme${stamp}`);
  const p1 = await dmUser(request, `dmlsp1${stamp}`);
  const p2 = await dmUser(request, `dmlsp2${stamp}`);
  const dm1Ch = await openDm(request, me, p1);
  const dm2Ch = await openDm(request, me, p2);
  await sendDm(request, me, dm2Ch, 'ranking bump');

  const list = await request.get(`${API}/me/dms`, {
    headers: me.headers,
  });
  await expect(list).toBeOK();
  const body = (await list.json()) as { items: Array<{ channelId: string }> };
  // p2 with recent message should come before p1 (no messages).
  const idxP2 = body.items.findIndex((i) => i.channelId === dm2Ch);
  const idxP1 = body.items.findIndex((i) => i.channelId === dm1Ch);
  expect(idxP2).toBeGreaterThanOrEqual(0);
  expect(idxP1).toBeGreaterThanOrEqual(0);
  expect(idxP2).toBeLessThan(idxP1);

  // A second message to the other DM must actually reverse the order.
  await sendDm(request, me, dm1Ch, 'newest');
  const refreshed = await request.get(`${API}/me/dms`, { headers: me.headers });
  await expect(refreshed).toBeOK();
  const next = (await refreshed.json()) as { items: Array<{ channelId: string }> };
  expect(next.items.map((item) => item.channelId)).toEqual([dm1Ch, dm2Ch]);
});
