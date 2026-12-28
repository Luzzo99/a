import { z } from 'zod';
import { IdSchema, LocaleSchema, TimestampSchema, TimezoneSchema } from './common';
import { PersonalitySchema } from './settings';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const PasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
/** One that exists already: it is compared, not judged. */
const CurrentPasswordSchema = z.string().min(1).max(PASSWORD_MAX_LENGTH);
/** The six digits of this half minute, or a recovery code. */
export const SecondFactorCodeSchema = z.string().trim().min(6).max(24);

export const PlatformSchema = z.enum(['ios', 'android', 'web']);
export type Platform = z.infer<typeof PlatformSchema>;

export const DeviceInfoSchema = z.object({
  name: z.string().trim().min(1).max(80),
  platform: PlatformSchema,
  appVersion: z.string().max(40).optional(),
});
export type DeviceInfo = z.infer<typeof DeviceInfoSchema>;

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: z.string().trim().min(1).max(80),
  locale: LocaleSchema.default('it'),
  timezone: TimezoneSchema.default('Europe/Rome'),
  /** How JARVIS will call them: empty for their name. Who does not say it leaves the choice to him. */
  address: PersonalitySchema.shape.address.optional(),
  device: DeviceInfoSchema,
});
export type RegisterRequest = z.input<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: CurrentPasswordSchema,
  /** For who has turned on the second factor: without it the answer is `second_factor_required`. */
  code: SecondFactorCodeSchema.optional(),
  device: DeviceInfoSchema,
});
export type LoginRequest = z.input<typeof LoginRequestSchema>;

export const RefreshRequestSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export const ForgotPasswordRequestSchema = z.object({ email: EmailSchema });
export const ResetPasswordRequestSchema = z.object({
  token: z.string().min(20).max(200),
  password: PasswordSchema,
});
export const ChangePasswordRequestSchema = z.object({
  currentPassword: CurrentPasswordSchema,
  newPassword: PasswordSchema,
});
export const DeleteAccountRequestSchema = z.object({
  password: CurrentPasswordSchema,
  confirm: z.literal('ELIMINA'),
});

/** For what must not be done by who has only found the phone open. */
export const ConfirmPasswordRequestSchema = z.object({ password: CurrentPasswordSchema });
export const ConfirmCodeRequestSchema = z.object({ code: SecondFactorCodeSchema });
export const ConfirmBothRequestSchema = z.object({
  password: CurrentPasswordSchema,
  code: SecondFactorCodeSchema,
});

/** What the app that makes the codes needs, once. */
export const SecondFactorSetupSchema = z.object({
  secret: z.string(),
  /** Opens that app on the phone where it is. */
  link: z.string(),
  /** The link as a code to frame with another phone: a row for each text, 1 where it is dark. */
  qr: z.array(z.string()),
});
export type SecondFactorSetup = z.infer<typeof SecondFactorSetupSchema>;

/** The server does not keep them: this is the only time they can be read. */
export const RecoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) });

export const UserSchema = z.object({
  id: IdSchema,
  email: z.string(),
  displayName: z.string(),
  locale: LocaleSchema,
  timezone: z.string(),
  plan: z.enum(['free', 'pro']),
  /** When they agreed that an external AI receives what it needs to answer. */
  aiConsentAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});
export type User = z.infer<typeof UserSchema>;

export const UpdateProfileRequestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80),
    locale: LocaleSchema,
    timezone: TimezoneSchema,
  })
  .partial();
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const SetAiConsentRequestSchema = z.object({ granted: z.boolean() });

export const TokenPairSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: TimestampSchema,
  refreshToken: z.string(),
  refreshTokenExpiresAt: TimestampSchema,
});
export type TokenPair = z.infer<typeof TokenPairSchema>;

export const AuthResponseSchema = z.object({ user: UserSchema, tokens: TokenPairSchema });
export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const SessionSchema = z.object({
  id: IdSchema,
  deviceName: z.string(),
  platform: PlatformSchema,
  appVersion: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: TimestampSchema,
  lastSeenAt: TimestampSchema,
  current: z.boolean(),
});
export type Session = z.infer<typeof SessionSchema>;

/**
 * The only account of a server that runs inside the page of the app. Nobody else can reach that
 * server, so the password protects nothing: it fills a field that every other server needs.
 */
export const STANDALONE_ACCOUNT = {
  email: 'io@jarvis.invalid',
  password: 'nessun-altro-arriva-qui',
} as const;
