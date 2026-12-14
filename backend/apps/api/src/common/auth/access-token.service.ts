import { Inject, Injectable } from '@nestjs/common';
import { ACCESS_TOKEN_TTL_SECONDS, STAFF_ROLES, type StaffRole } from '@nit/shared';
import { SignJWT, jwtVerify } from 'jose';
import { ENV, type Env } from '../../config/env.js';

const ISSUER = 'nit-api';
const AUDIENCE = 'nit-staff';

/** Who is calling, from a verified access token. */
export interface StaffPrincipal {
  accountId: string;
  role: StaffRole;
  /** Null only for master admins. */
  municipalityId: string | null;
  sessionId: string;
}

/**
 * Staff access tokens: HS256 JWTs, 15 minutes. Verified without a database call, so
 * every staff request stays fast; the short life bounds how long a disabled account
 * keeps access, and sign-out revokes the refresh token that would renew it.
 */
@Injectable()
export class AccessTokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  async issue(
    principal: StaffPrincipal,
    now = new Date(),
  ): Promise<{ token: string; expiresAt: Date }> {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const expiresAt = new Date((issuedAt + ACCESS_TOKEN_TTL_SECONDS) * 1000);
    const token = await new SignJWT({
      role: principal.role,
      mun: principal.municipalityId,
      sid: principal.sessionId,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(principal.accountId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
      .sign(this.key);
    return { token, expiresAt };
  }

  /** The principal, or null for anything that is not a valid, unexpired token from us. */
  async verify(token: string): Promise<StaffPrincipal | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      const role = payload.role as StaffRole;
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        !STAFF_ROLES.includes(role) ||
        (payload.mun !== null && typeof payload.mun !== 'string')
      ) {
        return null;
      }
      return {
        accountId: payload.sub,
        role,
        municipalityId: (payload.mun as string | null) ?? null,
        sessionId: payload.sid,
      };
    } catch {
      return null;
    }
  }
}
