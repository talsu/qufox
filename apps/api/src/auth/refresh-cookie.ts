import type { CookieOptions } from 'express';

export const REFRESH_COOKIE = 'refresh_token';

// Path is `/`: the browser sees /api/auth/..., the API sees /auth/..., so a narrower path
// would stop the cookie from being sent at all.
export function refreshCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: Number(process.env.REFRESH_TOKEN_TTL ?? 604800) * 1000,
  };
}
