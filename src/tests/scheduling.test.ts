import { describe, expect, it } from 'vitest';
import { getZonedParts, isValidTimeZone, parseDateTimeLocal, parseLocalDateTime, toDateTimeLocalValue, zonedDateTimeToUtc } from '@/lib/scheduling/timezones';
import { computeNextRun, describeRecurrence } from '@/lib/scheduling/recurrence';

describe('timezone helpers', () => {
  it('validates timezones', () => {
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });

  it('converts a New York wall time to UTC (standard time)', () => {
    const utc = parseLocalDateTime('2026-01-15', '09:30', 'America/New_York');
    expect(utc.toISOString()).toBe('2026-01-15T14:30:00.000Z');
  });

  it('converts a New York wall time to UTC during daylight saving time', () => {
    const utc = parseLocalDateTime('2026-07-15', '09:30', 'America/New_York');
    expect(utc.toISOString()).toBe('2026-07-15T13:30:00.000Z');
  });

  it('handles a spring-forward gap and fall-back overlap deterministically', () => {
    const gap = zonedDateTimeToUtc(2026, 3, 8, 2, 30, 'America/New_York');
    const after = new Date(gap.getTime() + 60_000);
    expect(after.getTime()).toBeGreaterThan(gap.getTime());
    const overlap = zonedDateTimeToUtc(2026, 11, 1, 1, 30, 'America/New_York');
    expect(Number.isNaN(overlap.getTime())).toBe(false);
  });

  it('rejects impossible dates', () => {
    expect(() => parseLocalDateTime('2026-02-31', '10:00', 'UTC')).toThrow();
    expect(() => parseLocalDateTime('2026-13-01', '10:00', 'UTC')).toThrow();
    expect(() => parseDateTimeLocal('bad', 'UTC')).toThrow();
  });

  it('formats datetime-local values in the target timezone', () => {
    const value = toDateTimeLocalValue(new Date('2026-01-15T14:30:00.000Z'), 'America/New_York');
    expect(value).toBe('2026-01-15T09:30');
    expect(getZonedParts(new Date('2026-01-15T14:30:00.000Z'), 'Asia/Tokyo')).toMatchObject({ hour: 23, minute: 30, day: 15 });
  });
});

describe('recurrence', () => {
  const after = new Date('2026-01-10T12:00:00.000Z'); // Saturday 12:00 UTC

  it('computes the next daily run strictly after the given time', () => {
    const next = computeNextRun({ recurrence: 'daily', timeOfDay: '09:00', timezone: 'UTC' }, after);
    expect(next.toISOString()).toBe('2026-01-11T09:00:00.000Z');
  });

  it('respects timezone for daily runs', () => {
    // 09:00 in Tokyo = 00:00 UTC. After 2026-01-10T12:00Z, next is 2026-01-11T00:00Z.
    const next = computeNextRun({ recurrence: 'daily', timeOfDay: '09:00', timezone: 'Asia/Tokyo' }, after);
    expect(next.toISOString()).toBe('2026-01-11T00:00:00.000Z');
  });

  it('computes weekly runs on the selected weekday', () => {
    const next = computeNextRun({ recurrence: 'weekly', timeOfDay: '10:00', dayOfWeek: 1, timezone: 'UTC' }, after);
    expect(next.toISOString()).toBe('2026-01-12T10:00:00.000Z'); // Monday
  });

  it('computes monthly runs on the selected day', () => {
    const next = computeNextRun({ recurrence: 'monthly', timeOfDay: '08:00', dayOfMonth: 1, timezone: 'UTC' }, after);
    expect(next.toISOString()).toBe('2026-02-01T08:00:00.000Z');
  });

  it('validates required fields', () => {
    expect(() => computeNextRun({ recurrence: 'weekly', timeOfDay: '10:00', timezone: 'UTC' }, after)).toThrow(/dayOfWeek/);
    expect(() => computeNextRun({ recurrence: 'monthly', timeOfDay: '10:00', timezone: 'UTC' }, after)).toThrow(/dayOfMonth/);
    expect(() => computeNextRun({ recurrence: 'daily', timeOfDay: '25:00', timezone: 'UTC' }, after)).toThrow();
  });

  it('describes recurrence for the UI', () => {
    expect(describeRecurrence({ recurrence: 'weekly', timeOfDay: '10:00', dayOfWeek: 1, timezone: 'UTC' })).toBe('Every Monday at 10:00 (UTC)');
    expect(describeRecurrence({ recurrence: 'daily', timeOfDay: '09:00', timezone: 'Europe/Berlin' })).toBe('Every day at 09:00 (Europe/Berlin)');
  });
});
