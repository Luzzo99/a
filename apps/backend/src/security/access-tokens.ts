import { AppError, type Clock } from '@jarvis/shared';
import { IdSchema } from '@jarvis/types';
import { errors, jwtVerify, SignJWT } from 'jose';

export const ACCESS_TOKEN_SECONDS = 15 * 60;

const ISSUER = 'jarvis';
const AUDIENCE = 'jarvis-app';

export class AccessTokens {
  constructor(
    private readonly secret: Uint8Array,
    private readonly clock: Clock,
  ) {}

  async issue(userId: string, sessionId: string): Promise<{ token: string; expiresAt: Date }> {
    const issuedAt = Math.floor(this.clock().getTime() / 1000);
    const expiresAt = issuedAt + ACCESS_TOKEN_SECONDS;
    const token = await new SignJWT({ sid: sessionId })
      .setProtectedHeader({ alg: 'HS256', typ: 'at+jwt' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(this.secret);
    return { token, expiresAt: new Date(expiresAt * 1000) };
  }

  async verify(token: string): Promise<{ userId: string; sessionId: string }> {
    try {
      const { payload } = await jwtVerify(token, this.secret, {
        algorithms: ['HS256'],
        typ: 'at+jwt',
        issuer: ISSUER,
        audience: AUDIENCE,
        currentDate: this.clock(),
      });
      const [user, session] = [IdSchema.safeParse(payload.sub), IdSchema.safeParse(payload.sid)];
      if (user.success && session.success) return { userId: user.data, sessionId: session.data };
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        throw new AppError('unauthenticated', "L'accesso è scaduto");
      }
    }
    throw new AppError('unauthenticated', 'Accesso non valido');
  }
}
