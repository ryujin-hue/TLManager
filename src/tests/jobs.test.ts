import { describe, expect, it } from 'vitest';
import { computeBackoffMs, computeRetryDelayMs, decideJobRetry } from '@/lib/jobs/backoff';
import { jobPayloadSchemas } from '@/lib/jobs/payloads';

describe('job backoff and retry classification', () => {
  it('grows exponentially and caps', () => {
    expect(computeBackoffMs(1)).toBe(30_000);
    expect(computeBackoffMs(2)).toBe(60_000);
    expect(computeBackoffMs(3)).toBe(120_000);
    expect(computeBackoffMs(20)).toBe(3_600_000);
    expect(computeBackoffMs(0)).toBe(30_000);
  });

  it('honours Telegram retry_after guidance first', () => {
    expect(computeRetryDelayMs({ attempt: 1, retryAfterSeconds: 12 })).toBe(12_500);
    expect(computeRetryDelayMs({ attempt: 2, retryAfterSeconds: 999_999 })).toBe(3_600_000);
    expect(computeRetryDelayMs({ attempt: 2 })).toBe(60_000);
  });

  it('retries only transient errors below the attempt limit', () => {
    expect(decideJobRetry({ retryable: true, retryAfterSeconds: null }, 1, 5)).toEqual({ retry: true, delayMs: 30_000 });
    expect(decideJobRetry({ retryable: true, retryAfterSeconds: 3 }, 1, 5)).toEqual({ retry: true, delayMs: 3_500 });
    expect(decideJobRetry({ retryable: false, retryAfterSeconds: null }, 1, 5)).toEqual({ retry: false, delayMs: 0 });
    expect(decideJobRetry({ retryable: true, retryAfterSeconds: null }, 5, 5)).toEqual({ retry: false, delayMs: 0 });
    expect(decideJobRetry({ retryable: true, retryAfterSeconds: 3 }, 5, 5)).toEqual({ retry: false, delayMs: 0 });
  });
});

describe('job payload schemas', () => {
  it('accepts valid payloads', () => {
    const id = '8f1b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
    expect(jobPayloadSchemas.send_scheduled_message.safeParse({ scheduledMessageId: id }).success).toBe(true);
    expect(jobPayloadSchemas.run_broadcast.safeParse({ campaignId: id }).success).toBe(true);
    expect(jobPayloadSchemas.send_recurring_message.safeParse({ recurringTaskId: id, scheduledFor: '2026-01-01T00:00:00.000Z' }).success).toBe(true);
  });

  it('rejects invalid payloads', () => {
    expect(jobPayloadSchemas.send_scheduled_message.safeParse({ scheduledMessageId: 'not-a-uuid' }).success).toBe(false);
    expect(jobPayloadSchemas.run_broadcast.safeParse({}).success).toBe(false);
    expect(jobPayloadSchemas.send_recurring_message.safeParse({ recurringTaskId: '00000000-0000-4000-8000-000000000000' }).success).toBe(false);
  });
});
