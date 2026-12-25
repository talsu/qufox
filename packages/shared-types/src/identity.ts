import { z } from 'zod';

// Sign-in through Qufox Identity. Server-side shapes: the flow and pending records live in
// Redis, the person comes from a verified ID token.
export const IdentityFlowSchema = z.object({
  browser: z.string(),
  verifier: z.string(),
  nonce: z.string(),
  from: z.string(),
  restore: z.boolean(),
});
export const IdentityPersonSchema = z.object({
  sub: z.guid(),
  email: z.string().email(),
  email_verified: z.literal(true),
  nonce: z.string(),
  auth_time: z.number(),
});
export const IdentityPendingSchema = z.object({
  sub: z.guid(),
  email: z.string().email(),
  from: z.string(),
  authTime: z.number(),
});
export const IdentityTokenSchema = z.object({ id_token: z.string() });
export const IdentityStatusSchema = z.object({ version: z.string().min(1).nullable() });
export type IdentityFlow = z.infer<typeof IdentityFlowSchema>;
export type IdentityPerson = z.infer<typeof IdentityPersonSchema>;
