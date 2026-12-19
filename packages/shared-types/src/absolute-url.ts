import { z } from 'zod';

// Zod 4's url() trims the value. Keep the original for length and scheme checks
// and for clients that use the exact input as a subscription key.
export const AbsoluteUrlSchema = z.string().refine((value) => {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}, 'Invalid url');
