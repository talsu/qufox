import { describe, expect, it } from 'vitest';
import { PresignedPostSchema } from './attachment';
import { AuditLogEntrySchema } from './audit';
import { SAVED_STATUS_BULK_LIMIT, SavedStatusBulkRequestSchema } from './saved-message';
import { CreateWebhookRequestSchema } from './webhook';

const id = 'AAAAAAAA-BBBB-0000-1111-222222222222';

describe('shared wire validation', () => {
  it('accepts canonical hex IDs without version/variant restrictions but rejects malformed IDs', () => {
    const messageIds = Array(SAVED_STATUS_BULK_LIMIT).fill(id);
    expect(SavedStatusBulkRequestSchema.parse({ messageIds })).toEqual({ messageIds });
    expect(SavedStatusBulkRequestSchema.safeParse({ messageIds: [id.slice(1)] }).success).toBe(
      false,
    );
  });

  it('rejects oversized batches before collecting per-item errors', () => {
    const messageIds = Array(SAVED_STATUS_BULK_LIMIT + 1).fill(null);
    const result = SavedStatusBulkRequestSchema.safeParse({ messageIds });
    expect(result.error?.issues).toMatchObject([{ code: 'too_big', path: ['messageIds'] }]);
  });

  it('accepts arbitrary POST field names with string values only', () => {
    const input = { method: 'POST', url: '/upload', fields: { 'x-amz-date': 'date' } };
    expect(PresignedPostSchema.parse(input)).toEqual(input);
    expect(PresignedPostSchema.safeParse({ ...input, fields: { key: 1 } }).success).toBe(false);
  });

  it('allows audit entries without details', () => {
    const input = {
      id,
      workspaceId: id,
      actorId: id,
      action: 'test',
      targetId: null,
      channelId: null,
      createdAt: '2026-01-01T00:00:00Z',
      actor: null,
    };
    expect(AuditLogEntrySchema.parse(input)).toEqual(input);
  });

  it('checks the original avatar URL scheme without trimming the input first', () => {
    const input = { channelId: 'aaaaaaaa-bbbb-4000-8111-222222222222', name: 'bot' };
    expect(
      CreateWebhookRequestSchema.safeParse({ ...input, avatarUrl: ' https://example.org' }).success,
    ).toBe(false);
  });
});
