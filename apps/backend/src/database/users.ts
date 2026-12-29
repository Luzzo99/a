import { AppError } from '@jarvis/shared';
import {
  DashboardWidgetIdSchema,
  DEFAULT_SETTINGS,
  UserSettingsSchema,
  type Locale,
  type UpdateProfileRequest,
  type UpdateSettingsRequest,
  type User,
  type UserSettings,
} from '@jarvis/types';
import { buildUpdate, isUniqueViolation, toJson, type Queryable } from './client';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  locale: Locale;
  timezone: string;
  plan: 'free' | 'pro';
  ai_consent_at: Date | null;
  /** Since when JARVIS may only answer and read. */
  locked_at: Date | null;
  created_at: Date;
}

export function toUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    locale: row.locale,
    timezone: row.timezone,
    plan: row.plan,
    aiConsentAt: row.ai_consent_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export async function insertUser(
  db: Queryable,
  input: {
    email: string;
    passwordHash: string;
    displayName: string;
    locale: Locale;
    timezone: string;
  },
): Promise<UserRow> {
  try {
    const { rows } = await db.query<UserRow>(
      `insert into users (email, password_hash, display_name, locale, timezone)
       values ($1, $2, $3, $4, $5) returning *`,
      [input.email, input.passwordHash, input.displayName, input.locale, input.timezone],
    );
    return rows[0] as UserRow;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('conflict', 'Esiste già un account con questa email');
    }
    throw error;
  }
}

export async function findUserByEmail(db: Queryable, email: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>('select * from users where email = $1', [email]);
  return rows[0] ?? null;
}

export async function findUser(db: Queryable, userId: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>('select * from users where id = $1', [userId]);
  return rows[0] ?? null;
}

export async function getUser(db: Queryable, userId: string): Promise<UserRow> {
  const user = await findUser(db, userId);
  if (!user) throw new AppError('not_found', 'Utente non trovato');
  return user;
}

export async function localeOf(db: Queryable, userId: string): Promise<Locale> {
  return (await getUser(db, userId)).locale;
}

export async function updateProfile(
  db: Queryable,
  userId: string,
  patch: UpdateProfileRequest,
): Promise<UserRow> {
  const update = buildUpdate(
    { display_name: patch.displayName, locale: patch.locale, timezone: patch.timezone },
    2,
  );
  if (!update) return getUser(db, userId);
  const { rows } = await db.query<UserRow>(
    `update users set ${update.sql}, updated_at = now() where id = $1 returning *`,
    [userId, ...update.params],
  );
  return rows[0] as UserRow;
}

/** Fills what was added after the settings were saved, so that old rows stay valid. */
function completeSettings(stored: Partial<UserSettings> | undefined): UserSettings {
  const merged = {
    ...DEFAULT_SETTINGS,
    ...stored,
    voice: { ...DEFAULT_SETTINGS.voice, ...stored?.voice },
    personality: { ...DEFAULT_SETTINGS.personality, ...stored?.personality },
    notifications: { ...DEFAULT_SETTINGS.notifications, ...stored?.notifications },
  };
  const known = merged.dashboard.filter(
    (item) => DashboardWidgetIdSchema.safeParse(item.id).success,
  );
  // A part of the screen that is new goes where it would have been.
  DEFAULT_SETTINGS.dashboard.forEach((item, index, all) => {
    if (known.some(({ id }) => id === item.id)) return;
    known.splice(known.findIndex(({ id }) => id === all[index - 1]?.id) + 1, 0, item);
  });
  const parsed = UserSettingsSchema.safeParse({ ...merged, dashboard: known });
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export async function getSettings(db: Queryable, userId: string): Promise<UserSettings> {
  const { rows } = await db.query<{ settings: Partial<UserSettings> }>(
    'select settings from user_settings where user_id = $1',
    [userId],
  );
  return completeSettings(rows[0]?.settings);
}

export async function updateSettings(
  db: Queryable,
  userId: string,
  patch: UpdateSettingsRequest,
): Promise<UserSettings> {
  const { rows } = await db.query<{ settings: Partial<UserSettings> }>(
    `insert into user_settings (user_id, settings) values ($1, $2)
     on conflict (user_id) do update
       set settings = user_settings.settings || excluded.settings
             || case when excluded.settings -> 'voice' is null then '{}'
                  else jsonb_build_object('voice',
                    coalesce(user_settings.settings -> 'voice', '{}') || (excluded.settings -> 'voice'))
                end,
           updated_at = now()
     returning settings`,
    [userId, toJson(patch)],
  );
  return completeSettings(rows[0]?.settings);
}
