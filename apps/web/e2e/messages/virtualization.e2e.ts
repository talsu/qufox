import { openChannel, seedMessages } from './_desktop';
import { test, expect } from '@playwright/test';
import { bootstrapWorkspace, signupToken } from '../mobile/_helpers';

// task-043 C: ensure the virtualizer only mounts a bounded window of the 1000 seeds.
test.setTimeout(180_000);

test('1000-message channel renders with bounded DOM (task-043 C)', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `pl5-virt-${stamp}@qufox.dev`;
  const username = `plvirt${stamp}`;
  const slug = `pl-virt-${stamp.toString(36)}`;
  const token = await signupToken(request, email, username);
  const { workspaceId, channelIds } = await bootstrapWorkspace(request, token, {
    name: 'Virt',
    slug,
    channels: ['general'],
  });

  await seedMessages(request, token, workspaceId, channelIds.general!, 1000, 'seeded message');
  await openChannel(page, email, slug);

  // Wait for the message list to mount and the first paint to settle.
  await expect(page.getByTestId('msg-list')).toBeVisible();
  await expect(page.getByTestId('virtual-list-inner')).toBeVisible();
  await page.waitForTimeout(800);

  // The virtualizer should render <= visible window + overscan*2 (16)
  // rows. With a 600-1000px viewport / ~64px row, visible ~= 10-16,
  // overscan adds 8 each side. Cap at 60 to allow generous variance.
  const rowCount = await page.locator('[data-testid="message-row"]').count();
  expect(rowCount).toBeGreaterThan(0);
  expect(rowCount).toBeLessThanOrEqual(60);

  // Sanity: we seeded 1000 messages but the DOM holds at most ~50.
  // Also verify no >50% of the seeds materialized as DOM nodes.
  expect(rowCount).toBeLessThan(500);
});
