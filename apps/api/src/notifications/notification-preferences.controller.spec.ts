import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.module';
import { NotificationPreferencesController } from './notification-preferences.controller';
import type { NotificationPreferencesService } from './notification-preferences.service';

const user = {
  id: 'viewer',
  email: 'test@example.invalid',
  username: 'viewer',
  emailVerified: true,
};
const preference = { eventType: 'FRIEND_REQUEST', channel: 'OFF' };
const workspaceId = '11111111-1111-4111-8111-111111111111';

function setup() {
  const upsert = vi.fn().mockResolvedValue({ id: 'pref' });
  const findUnique = vi.fn().mockResolvedValue(null);
  const controller = new NotificationPreferencesController(
    { upsert } as unknown as NotificationPreferencesService,
    { workspaceMember: { findUnique } } as unknown as PrismaService,
  );
  return { controller, upsert, findUnique };
}

describe('notification preference policy', () => {
  it('writes global FRIEND_REQUEST for the authenticated user only', async () => {
    const { controller, upsert, findUnique } = setup();
    const input = { ...preference, userId: 'other' };
    await expect(controller.upsert(user, input)).resolves.toEqual({ id: 'pref' });
    expect(upsert).toHaveBeenCalledWith({ ...preference, userId: user.id, workspaceId: null });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('requires membership for a workspace override', async () => {
    const { controller, upsert, findUnique } = setup();
    const input = { ...preference, workspaceId };
    await expect(controller.upsert(user, input)).rejects.toMatchObject({
      code: 'WORKSPACE_NOT_MEMBER',
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(findUnique).toHaveBeenCalledWith({
      where: { workspaceId_userId: { workspaceId, userId: user.id } },
      select: { userId: true },
    });
    findUnique.mockResolvedValueOnce({ userId: user.id });
    await controller.upsert(user, input);
    expect(upsert).toHaveBeenCalledWith({ ...input, userId: user.id });
  });

  it.each([{ eventType: 'UNKNOWN' }, { channel: 'EMAIL' }, { workspaceId: '' }])(
    'rejects invalid input %j before accessing storage',
    async (invalid) => {
      const { controller, upsert, findUnique } = setup();
      await expect(controller.upsert(user, { ...preference, ...invalid })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      expect(findUnique).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
    },
  );
});
