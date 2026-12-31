import { describe, expect, it } from 'vitest';
import {
  containsLink,
  evaluateModeration,
  findMatchingKeyword,
  keywordMatches,
  renderMessageTemplate,
  type ModerationRulesConfig,
} from '@/lib/moderation/rules';

const baseRules: ModerationRulesConfig = {
  anti_spam_enabled: true,
  flood_enabled: false,
  flood_max_messages: 8,
  flood_window_seconds: 30,
  links_enabled: false,
  link_action: 'delete',
  keywords_enabled: false,
  keyword_action: 'warn',
  warn_threshold: 3,
  warn_action: 'mute',
  mute_duration_seconds: 600,
};

const now = new Date('2026-01-01T12:00:00.000Z');

describe('link detection', () => {
  it('detects common link forms', () => {
    expect(containsLink('visit https://example.com now')).toBe(true);
    expect(containsLink('see www.example.com')).toBe(true);
    expect(containsLink('join t.me/spamchannel')).toBe(true);
    expect(containsLink('https://telegram.me/abc')).toBe(true);
  });

  it('ignores plain text and emails', () => {
    expect(containsLink('hello world')).toBe(false);
    expect(containsLink('mail me at user@example.com')).toBe(false);
  });
});

describe('keyword matching', () => {
  it('supports contains, word and exact match types', () => {
    expect(keywordMatches({ term: 'spam', match_type: 'contains' }, 'This is SPAM!')).toBe(true);
    expect(keywordMatches({ term: 'spam', match_type: 'word' }, 'spammer')).toBe(false);
    expect(keywordMatches({ term: 'spam', match_type: 'word' }, 'buy spam now')).toBe(true);
    expect(keywordMatches({ term: 'spam', match_type: 'exact' }, 'spam')).toBe(true);
    expect(keywordMatches({ term: 'spam', match_type: 'exact' }, 'spam now')).toBe(false);
  });

  it('finds the first matching keyword', () => {
    const match = findMatchingKeyword(
      [
        { term: 'casino', match_type: 'word' },
        { term: 'crypto', match_type: 'contains' },
      ],
      'Free CRYPTO signals',
    );
    expect(match?.term).toBe('crypto');
  });
});

describe('evaluateModeration', () => {
  it('does nothing when the master switch is off', () => {
    const decision = evaluateModeration({
      text: 'https://spam.example',
      floodCount: 100,
      rules: { ...baseRules, anti_spam_enabled: false, links_enabled: true },
      keywords: [],
      recentWarnings: 0,
      now,
    });
    expect(decision.action).toBeNull();
    expect(decision.deleteMessage).toBe(false);
  });

  it('deletes links with the delete action', () => {
    const decision = evaluateModeration({
      text: 'check https://example.com',
      floodCount: 0,
      rules: { ...baseRules, links_enabled: true, link_action: 'delete' },
      keywords: [],
      recentWarnings: 0,
      now,
    });
    expect(decision.action).toBe('delete');
    expect(decision.deleteMessage).toBe(true);
    expect(decision.trigger).toBe('link');
  });

  it('adds a warning and escalates at the threshold', () => {
    const rules: ModerationRulesConfig = { ...baseRules, keywords_enabled: true, keyword_action: 'warn', warn_threshold: 2, warn_action: 'mute' };
    const keywords = [{ term: 'badword', match_type: 'contains' as const }];

    const first = evaluateModeration({ text: 'badword here', floodCount: 0, rules, keywords, recentWarnings: 0, now });
    expect(first.action).toBe('warn');
    expect(first.warningsToAdd).toBe(1);
    expect(first.escalated).toBe(false);

    const second = evaluateModeration({ text: 'badword again', floodCount: 0, rules, keywords, recentWarnings: 1, now });
    expect(second.action).toBe('mute');
    expect(second.escalated).toBe(true);
    expect(second.muteUntil?.getTime()).toBe(now.getTime() + 600_000);
  });

  it('mutes on flood above the configured maximum', () => {
    const rules: ModerationRulesConfig = { ...baseRules, flood_enabled: true, flood_max_messages: 5 };
    const under = evaluateModeration({ text: 'hello', floodCount: 5, rules, keywords: [], recentWarnings: 0, now });
    expect(under.action).toBeNull();
    const over = evaluateModeration({ text: 'hello', floodCount: 6, rules, keywords: [], recentWarnings: 0, now });
    expect(over.action).toBe('mute');
    expect(over.trigger).toBe('flood');
    expect(over.deleteMessage).toBe(false);
  });

  it('prefers the strongest triggered action', () => {
    const rules: ModerationRulesConfig = {
      ...baseRules,
      links_enabled: true,
      link_action: 'delete',
      keywords_enabled: true,
      keyword_action: 'ban',
    };
    const decision = evaluateModeration({
      text: 'badword https://example.com',
      floodCount: 0,
      rules,
      keywords: [{ term: 'badword', match_type: 'contains' }],
      recentWarnings: 0,
      now,
    });
    expect(decision.action).toBe('ban');
    expect(decision.deleteMessage).toBe(true);
    expect(decision.trigger).toBe('keyword');
  });

  it('ignores messages with no triggers', () => {
    const decision = evaluateModeration({
      text: 'normal conversation',
      floodCount: 1,
      rules: { ...baseRules, links_enabled: true, keywords_enabled: true },
      keywords: [{ term: 'casino', match_type: 'word' }],
      recentWarnings: 0,
      now,
    });
    expect(decision.action).toBeNull();
  });
});

describe('renderMessageTemplate', () => {
  it('replaces placeholders and handles missing values', () => {
    expect(renderMessageTemplate('Welcome {name} ({username}) to {chat}!', { name: 'Ada', username: 'ada', chat: 'Dev' })).toBe(
      'Welcome Ada (@ada) to Dev!',
    );
    expect(renderMessageTemplate('Hi {name}', {})).toBe('Hi there');
  });
});
