import { z } from 'zod';
import { isValidTimeZone } from '@/lib/scheduling/timezones';

export const BOT_TOKEN_PATTERN = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;

export const botTokenSchema = z
  .string()
  .trim()
  .regex(BOT_TOKEN_PATTERN, 'That does not look like a Telegram bot token (expected 123456:ABC...)');

export const workspaceNameSchema = z.string().trim().min(1, 'Name is required').max(120, 'Name is too long');

export const roleSchema = z.enum(['admin', 'moderator', 'viewer']);

export const chatRefSchema = z
  .string()
  .trim()
  .min(1, 'Enter a chat ID or @username')
  .max(100)
  .refine(
    (value) => /^-?\d{5,20}$/.test(value) || /^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(value),
    'Use a numeric chat ID (for example -1001234567890) or a public @username',
  );

export const messageTextSchema = z.string().trim().min(1, 'Message text is required').max(4096, 'Telegram messages are limited to 4096 characters');

export const actionEnum = z.enum(['delete', 'warn', 'mute', 'ban']);

export const moderationRulesSchema = z.object({
  anti_spam_enabled: z.boolean(),
  flood_enabled: z.boolean(),
  flood_max_messages: z.number().int().min(2).max(100),
  flood_window_seconds: z.number().int().min(5).max(600),
  links_enabled: z.boolean(),
  link_action: actionEnum,
  keywords_enabled: z.boolean(),
  keyword_action: actionEnum,
  warn_threshold: z.number().int().min(1).max(20),
  warn_action: actionEnum,
  mute_duration_seconds: z.number().int().min(60).max(2_592_000),
});

export const keywordSchema = z.object({
  term: z.string().trim().min(1, 'Keyword is required').max(200),
  match_type: z.enum(['contains', 'word', 'exact']),
});

export const timezoneSchema = z.string().refine(isValidTimeZone, 'Select a valid timezone');

export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm format');

export const templateSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(120),
  body: messageTextSchema,
});

export const scheduledMessageSchema = z.object({
  chat_id: z.string().uuid('Select a chat'),
  message_text: messageTextSchema,
  scheduled_at: z.string().min(1, 'Choose a date and time'),
  timezone: timezoneSchema,
});

export const recurringTaskSchema = z
  .object({
    chat_id: z.string().uuid('Select a chat'),
    name: z.string().trim().min(1, 'Name is required').max(120),
    message_text: messageTextSchema,
    recurrence: z.enum(['daily', 'weekly', 'monthly']),
    time_of_day: timeOfDaySchema,
    day_of_week: z.number().int().min(0).max(6).nullable(),
    day_of_month: z.number().int().min(1).max(28).nullable(),
    timezone: timezoneSchema,
  })
  .refine((data) => data.recurrence !== 'weekly' || data.day_of_week !== null, {
    message: 'Choose a weekday for weekly recurrence',
    path: ['day_of_week'],
  })
  .refine((data) => data.recurrence !== 'monthly' || data.day_of_month !== null, {
    message: 'Choose a day of month for monthly recurrence',
    path: ['day_of_month'],
  });

export const broadcastSchema = z.object({
  name: z.string().trim().min(1, 'Campaign name is required').max(120),
  message_text: messageTextSchema,
  chat_ids: z.array(z.string().uuid()).min(1, 'Select at least one destination chat'),
});

export const autoReplySchema = z.object({
  chat_id: z.string().uuid('Select a chat'),
  trigger_text: z.string().trim().min(1, 'Trigger text is required').max(200),
  match_type: z.enum(['contains', 'exact', 'startswith']),
  reply_text: z.string().trim().min(1, 'Reply text is required').max(4096),
});

export const welcomeSettingsSchema = z.object({
  chat_id: z.string().uuid('Select a chat'),
  welcome_enabled: z.boolean(),
  welcome_text: z.string().max(4096),
  goodbye_enabled: z.boolean(),
  goodbye_text: z.string().max(4096),
});

/** Convert a checkbox/FORM value to boolean. */
export function formBoolean(value: FormDataEntryValue | null): boolean {
  return value === 'on' || value === 'true' || value === '1';
}

export function formString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

export function formNumber(formData: FormData, key: string, fallback: number): number {
  const value = formData.get(key);
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function formError(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid input';
}

/** Normalise PostgreSQL/PostgREST errors into a safe user-facing message. */
export function databaseErrorMessage(error: { message?: string; code?: string } | null): string {
  if (!error) return 'Unknown database error';
  if (error.code === '23505' || error.code === '23514' || error.code === '23503' || error.code === '22P02') {
    return error.message ?? 'Invalid or duplicate data';
  }
  if (error.code === '42501') return 'You do not have permission to perform this action';
  return error.message ?? 'Database error';
}
