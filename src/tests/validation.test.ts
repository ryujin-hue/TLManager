import { describe, expect, it } from 'vitest';
import { can, isWorkspaceRole } from '@/lib/roles';
import { BOT_TOKEN_PATTERN, botTokenSchema, chatRefSchema, databaseErrorMessage, formBoolean, messageTextSchema, moderationRulesSchema, recurringTaskSchema } from '@/lib/validation';
import { toRights, findMissingForFeature, FEATURES } from '@/lib/feature-status';

describe('role permissions', () => {
  it('allows only owners to delete the workspace', () => {
    expect(can('owner', 'workspace:delete')).toBe(true);
    expect(can('admin', 'workspace:delete')).toBe(false);
    expect(can('moderator', 'workspace:delete')).toBe(false);
    expect(can('viewer', 'workspace:delete')).toBe(false);
    expect(can(null, 'workspace:delete')).toBe(false);
  });

  it('restricts bot and chat connection management to owner and admin', () => {
    expect(can('owner', 'bots:manage')).toBe(true);
    expect(can('admin', 'bots:manage')).toBe(true);
    expect(can('moderator', 'bots:manage')).toBe(false);
    expect(can('moderator', 'chats:operate')).toBe(true);
    expect(can('moderator', 'chats:connect')).toBe(false);
    expect(can('viewer', 'chats:operate')).toBe(false);
  });

  it('validates role names', () => {
    expect(isWorkspaceRole('owner')).toBe(true);
    expect(isWorkspaceRole('superadmin')).toBe(false);
  });
});

describe('input validation', () => {
  it('validates bot tokens', () => {
    expect(botTokenSchema.safeParse('123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw').success).toBe(true);
    expect(botTokenSchema.safeParse('not-a-token').success).toBe(false);
    expect(BOT_TOKEN_PATTERN.test('123:short')).toBe(false);
  });

  it('validates chat references', () => {
    expect(chatRefSchema.safeParse('-1001234567890').success).toBe(true);
    expect(chatRefSchema.safeParse('@mychannel').success).toBe(true);
    expect(chatRefSchema.safeParse('mychannel').success).toBe(false);
    expect(chatRefSchema.safeParse('@ab').success).toBe(false);
  });

  it('enforces Telegram message length limits', () => {
    expect(messageTextSchema.safeParse('hello').success).toBe(true);
    expect(messageTextSchema.safeParse('').success).toBe(false);
    expect(messageTextSchema.safeParse('x'.repeat(4097)).success).toBe(false);
  });

  it('requires weekday/day of month for weekly/monthly recurrence', () => {
    const base = {
      chat_id: '8f1b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      name: 'Task',
      message_text: 'Hello',
      time_of_day: '09:00',
      timezone: 'UTC',
    };
    expect(recurringTaskSchema.safeParse({ ...base, recurrence: 'weekly', day_of_week: null, day_of_month: null }).success).toBe(false);
    expect(recurringTaskSchema.safeParse({ ...base, recurrence: 'weekly', day_of_week: 1, day_of_month: null }).success).toBe(true);
    expect(recurringTaskSchema.safeParse({ ...base, recurrence: 'monthly', day_of_week: null, day_of_month: null }).success).toBe(false);
    expect(recurringTaskSchema.safeParse({ ...base, recurrence: 'monthly', day_of_week: null, day_of_month: 31 }).success).toBe(false);
    expect(recurringTaskSchema.safeParse({ ...base, recurrence: 'daily', day_of_week: null, day_of_month: null }).success).toBe(true);
  });

  it('validates moderation rules with conservative bounds', () => {
    const valid = {
      anti_spam_enabled: true,
      flood_enabled: true,
      flood_max_messages: 8,
      flood_window_seconds: 30,
      links_enabled: true,
      link_action: 'delete',
      keywords_enabled: false,
      keyword_action: 'warn',
      warn_threshold: 3,
      warn_action: 'mute',
      mute_duration_seconds: 3600,
    };
    expect(moderationRulesSchema.safeParse(valid).success).toBe(true);
    expect(moderationRulesSchema.safeParse({ ...valid, link_action: 'explode' }).success).toBe(false);
    expect(moderationRulesSchema.safeParse({ ...valid, flood_window_seconds: 1 }).success).toBe(false);
    expect(moderationRulesSchema.safeParse({ ...valid, mute_duration_seconds: 10 }).success).toBe(false);
  });

  it('parses checkbox values and hides raw database details', () => {
    expect(formBoolean('on')).toBe(true);
    expect(formBoolean(null)).toBe(false);
    expect(databaseErrorMessage({ code: '42501', message: 'row-level security' })).toContain('permission');
  });
});

describe('feature status', () => {
  it('computes missing permissions from stored rows', () => {
    const row = { is_admin: true, can_delete_messages: true };
    expect(toRights(row).canDeleteMessages).toBe(true);
    expect(toRights(row).canRestrictMembers).toBe(false);
    const deleteFeature = FEATURES.find((feature) => feature.key === 'delete_messages');
    const restrictFeature = FEATURES.find((feature) => feature.key === 'restrict_members');
    expect(deleteFeature && findMissingForFeature(row, deleteFeature)).toEqual([]);
    expect(restrictFeature && findMissingForFeature(row, restrictFeature)).toEqual(['Restrict members']);
  });
});
