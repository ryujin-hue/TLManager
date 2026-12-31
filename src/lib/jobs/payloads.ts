import { z } from 'zod';

/** Runtime validation for durable job payloads. */
export const jobPayloadSchemas = {
  send_scheduled_message: z.object({ scheduledMessageId: z.string().uuid() }),
  run_broadcast: z.object({ campaignId: z.string().uuid() }),
  send_recurring_message: z.object({ recurringTaskId: z.string().uuid(), scheduledFor: z.string().datetime() }),
};

export type JobPayloadType = keyof typeof jobPayloadSchemas;
