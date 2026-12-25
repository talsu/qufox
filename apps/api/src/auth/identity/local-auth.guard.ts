import { CanActivate, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error';
import { ErrorCode } from '../../common/errors/error-code.enum';
import { identityEnabled } from './identity.service';

/** Password, passkey, 2FA and sign-up routes of the messenger. Closed while Identity owns accounts. */
@Injectable()
export class LocalAuthGuard implements CanActivate {
  canActivate(): boolean {
    if (identityEnabled()) throw new DomainError(ErrorCode.NOT_FOUND, 'managed by Qufox account');
    return true;
  }
}

/** The opposite: routes that exist only with Identity. */
@Injectable()
export class IdentityGuard implements CanActivate {
  canActivate(): boolean {
    if (!identityEnabled()) throw new DomainError(ErrorCode.NOT_FOUND, 'not found');
    return true;
  }
}
