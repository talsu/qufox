import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { SignupRequestSchema } from '@qufox/shared-types';
import { DomainError } from '../../common/errors/domain-error';
import { ErrorCode } from '../../common/errors/error-code.enum';
import { Public } from '../decorators/public.decorator';
import { BetaInviteRequiredGuard } from '../guards/beta-invite-required.guard';
import { RateLimitService } from '../services/rate-limit.service';
import { TokenService } from '../services/token.service';
import { REFRESH_COOKIE, refreshCookieOptions } from '../refresh-cookie';
import { IdentityService, SignInProblem } from './identity.service';
import { IdentityGuard } from './local-auth.guard';

const FLOW_COOKIE = 'identity_flow';
const PENDING_COOKIE = 'identity_pending';
// Lax: the browser returns here through a redirect from the provider.
const cookieOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
});
const web = () => (process.env.WEB_URL ?? 'http://localhost:45173').replace(/\/$/, '');
const meta = (req: Request) => ({ userAgent: req.get('user-agent'), ip: req.ip });

@Public()
@UseGuards(IdentityGuard)
@Controller('auth/identity')
export class IdentityController {
  constructor(
    private readonly identity: IdentityService,
    private readonly tokens: TokenService,
    private readonly rate: RateLimitService,
  ) {}

  @Get('start')
  @Header('Cache-Control', 'no-store')
  async start(
    @Query() query: { from?: unknown; fresh?: unknown; restore?: unknown },
    @Res() res: Response,
  ): Promise<void> {
    // Visitors share one address behind the load balancer, so this only protects the service.
    await this.rate.enforce([{ key: 'identity:start', windowSec: 60, max: 600 }]);
    const { url, browser } = await this.identity.start({
      from: query.from,
      fresh: query.fresh === '1',
      restore: query.restore === '1',
    });
    res.cookie(FLOW_COOKIE, browser, { ...cookieOptions(), maxAge: 600_000 });
    res.redirect(303, url);
  }

  @Get('callback')
  @Header('Cache-Control', 'no-store')
  async callback(
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const cookies: Record<string, string | undefined> = req.cookies ?? {};
    res.clearCookie(FLOW_COOKIE, cookieOptions());
    try {
      const result = await this.identity.callback(query, cookies[FLOW_COOKIE], meta(req));
      if ('pending' in result) {
        res.cookie(PENDING_COOKIE, result.pending, { ...cookieOptions(), maxAge: 1_800_000 });
        res.redirect(303, `${web()}/signup?from=${encodeURIComponent(result.from)}`);
        return;
      }
      await this.replace(cookies[REFRESH_COOKIE], result.session!, res);
      res.redirect(303, web() + result.from);
    } catch (error) {
      if (!(error instanceof SignInProblem)) throw error;
      const back = new URLSearchParams({ error: error.reason, from: error.from });
      res.redirect(303, `${web()}/login?${back}`);
    }
  }

  @Get('pending')
  @Header('Cache-Control', 'no-store')
  async pending(@Req() req: Request) {
    const person = await this.identity.pending(req.cookies?.[PENDING_COOKIE]);
    return { email: person?.email ?? null };
  }

  @UseGuards(BetaInviteRequiredGuard)
  @Post('complete')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async complete(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (req.headers.origin !== new URL(web()).origin)
      throw new DomainError(ErrorCode.AUTH_INVALID_TOKEN, 'origin not allowed');
    const parsed = SignupRequestSchema.pick({ username: true }).safeParse(body);
    if (!parsed.success)
      throw new DomainError(ErrorCode.VALIDATION_FAILED, 'username has invalid characters');
    const cookies: Record<string, string | undefined> = req.cookies ?? {};
    const result = await this.identity.complete(
      cookies[PENDING_COOKIE],
      parsed.data.username,
      meta(req),
    );
    res.clearCookie(PENDING_COOKIE, cookieOptions());
    await this.replace(cookies[REFRESH_COOKIE], result.session, res);
    return { from: result.from };
  }

  private async replace(previous: string | undefined, next: string, res: Response) {
    if (previous) await this.tokens.revokeRaw(previous);
    res.cookie(REFRESH_COOKIE, next, refreshCookieOptions());
  }
}
