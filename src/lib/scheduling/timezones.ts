/** Timezone helpers built on Intl. No external dependency. */

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
}

/** Wall-clock parts of an instant in a timezone. */
export function getZonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = Number.parseInt(part.value, 10);
  }
  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour,
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

/** Offset (ms) to add to UTC to get local time in the timezone at that instant. */
function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const p = getZonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Convert a wall-clock date/time in a timezone to the matching UTC instant.
 * Handles DST transitions by iterating the offset twice.
 */
export function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let offset = timeZoneOffsetMs(new Date(guess), timeZone);
  let utc = guess - offset;
  offset = timeZoneOffsetMs(new Date(utc), timeZone);
  utc = guess - offset;
  return new Date(utc);
}

/** Parse "YYYY-MM-DD" and "HH:mm" wall time in a timezone into a UTC date. */
export function parseLocalDateTime(dateStr: string, timeStr: string, timeZone: string): Date {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr);
  if (!dateMatch || !timeMatch) throw new Error('Invalid date or time format');
  if (!isValidTimeZone(timeZone)) throw new Error('Invalid timezone');
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error('Date or time is out of range');
  }
  const result = zonedDateTimeToUtc(year, month, day, hour, minute, timeZone);
  // Validate that the wall-clock date actually exists (e.g. reject 31 February).
  const check = getZonedParts(result, timeZone);
  if (check.year !== year || check.month !== month || check.day !== day || check.hour !== hour) {
    throw new Error('Date or time does not exist in this timezone');
  }
  return result;
}

/** Convert a datetime-local input value ("YYYY-MM-DDTHH:mm") with a timezone to UTC. */
export function parseDateTimeLocal(value: string, timeZone: string): Date {
  const [datePart, timePart] = value.split('T');
  if (!datePart || !timePart) throw new Error('Invalid datetime value');
  return parseLocalDateTime(datePart, timePart.slice(0, 5), timeZone);
}

/** Format an instant as "YYYY-MM-DDTHH:mm" in a timezone for datetime-local inputs. */
export function toDateTimeLocalValue(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export const COMMON_TIMEZONES = [
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/Moscow',
  'Asia/Dubai',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'America/Sao_Paulo',
];
