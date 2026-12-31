import { getZonedParts, isValidTimeZone, zonedDateTimeToUtc } from './timezones';

export const RECURRENCE_TYPES = ['daily', 'weekly', 'monthly'] as const;
export type RecurrenceType = (typeof RECURRENCE_TYPES)[number];

export interface RecurrenceConfig {
  recurrence: RecurrenceType;
  /** "HH:mm" in the configured timezone */
  timeOfDay: string;
  /** 0 = Sunday ... 6 = Saturday (required for weekly) */
  dayOfWeek?: number | null;
  /** 1-28 (required for monthly) */
  dayOfMonth?: number | null;
  timezone: string;
}

function parseTime(timeOfDay: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeOfDay);
  if (!match) throw new Error('timeOfDay must be HH:mm');
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/**
 * Compute the first occurrence strictly after `after` for a recurring schedule.
 * Works on local calendar dates in the target timezone (DST-aware).
 */
export function computeNextRun(config: RecurrenceConfig, after: Date): Date {
  if (!isValidTimeZone(config.timezone)) throw new Error('Invalid timezone');
  const { hour, minute } = parseTime(config.timeOfDay);
  if (config.recurrence === 'weekly' && (config.dayOfWeek === null || config.dayOfWeek === undefined)) {
    throw new Error('dayOfWeek is required for weekly recurrence');
  }
  if (config.recurrence === 'monthly' && (config.dayOfMonth === null || config.dayOfMonth === undefined)) {
    throw new Error('dayOfMonth is required for monthly recurrence');
  }

  const local = getZonedParts(after, config.timezone);
  // Start one calendar day ahead in local time to guarantee "strictly after".
  const startDayUtc = new Date(Date.UTC(local.year, local.month - 1, local.day));
  startDayUtc.setUTCDate(startDayUtc.getUTCDate() + 1);

  for (let i = 0; i < 400; i += 1) {
    const dayUtc = new Date(startDayUtc.getTime());
    dayUtc.setUTCDate(startDayUtc.getUTCDate() + i);
    const year = dayUtc.getUTCFullYear();
    const month = dayUtc.getUTCMonth() + 1;
    const day = dayUtc.getUTCDate();

    if (config.recurrence === 'weekly' && dayUtc.getUTCDay() !== config.dayOfWeek) continue;
    if (config.recurrence === 'monthly' && day !== config.dayOfMonth) continue;

    const candidate = zonedDateTimeToUtc(year, month, day, hour, minute, config.timezone);
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  throw new Error('Unable to compute next run time within 400 days');
}

/** Human readable recurrence summary for the UI. */
export function describeRecurrence(config: RecurrenceConfig): string {
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  if (config.recurrence === 'daily') return `Every day at ${config.timeOfDay} (${config.timezone})`;
  if (config.recurrence === 'weekly') {
    const name = config.dayOfWeek !== null && config.dayOfWeek !== undefined ? dayNames[config.dayOfWeek] ?? '?' : '?';
    return `Every ${name} at ${config.timeOfDay} (${config.timezone})`;
  }
  return `Day ${config.dayOfMonth ?? '?'} of every month at ${config.timeOfDay} (${config.timezone})`;
}
