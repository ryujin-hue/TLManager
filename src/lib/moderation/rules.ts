export type ModerationAction = 'delete' | 'warn' | 'mute' | 'ban';
export type KeywordMatchType = 'contains' | 'word' | 'exact';

export interface ModerationRulesConfig {
  anti_spam_enabled: boolean;
  flood_enabled: boolean;
  flood_max_messages: number;
  flood_window_seconds: number;
  links_enabled: boolean;
  link_action: ModerationAction;
  keywords_enabled: boolean;
  keyword_action: ModerationAction;
  warn_threshold: number;
  warn_action: ModerationAction;
  mute_duration_seconds: number;
}

export interface KeywordRule {
  term: string;
  match_type: KeywordMatchType;
}

export type ModerationTriggerRule = 'flood' | 'link' | 'keyword';

export interface ModerationInput {
  text: string;
  floodCount: number;
  rules: ModerationRulesConfig;
  keywords: KeywordRule[];
  recentWarnings: number;
  now: Date;
}

export interface ModerationDecision {
  /** Final action for the offending message author, or null when no rule matched. */
  action: ModerationAction | null;
  deleteMessage: boolean;
  trigger: ModerationTriggerRule | null;
  ruleLabel: string;
  matchedKeyword: string | null;
  warningsToAdd: number;
  resultingWarnings: number;
  escalated: boolean;
  muteUntil: Date | null;
  explanation: string;
}

const ACTION_PRIORITY: Record<ModerationAction, number> = { delete: 1, warn: 2, mute: 3, ban: 4 };

const ACTION_VERBS: Record<ModerationAction, string> = {
  delete: 'message deleted',
  warn: 'warning issued',
  mute: 'member muted',
  ban: 'member banned',
};

const LINK_PATTERN = /(https?:\/\/|www\.|(?:^|[\s(])t\.me\/|(?:^|[\s(])telegram\.me\/|(?:^|[\s(])telegram\.dog\/)/i;

export function normalizeText(text: string): string {
  return text.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function containsLink(text: string): boolean {
  return LINK_PATTERN.test(text);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function keywordMatches(rule: KeywordRule, text: string): boolean {
  const term = normalizeText(rule.term);
  if (!term) return false;
  const normalized = normalizeText(text);
  if (rule.match_type === 'exact') return normalized === term;
  if (rule.match_type === 'contains') return normalized.includes(term);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu');
  return pattern.test(normalized);
}

export function findMatchingKeyword(keywords: KeywordRule[], text: string): KeywordRule | null {
  for (const rule of keywords) {
    if (keywordMatches(rule, text)) return rule;
  }
  return null;
}

interface Trigger {
  rule: ModerationTriggerRule;
  action: ModerationAction;
  label: string;
  keyword: string | null;
}

/**
 * Evaluate a message against conservative moderation rules.
 * The strongest triggered action wins; warnings escalate once the threshold is reached.
 */
export function evaluateModeration(input: ModerationInput): ModerationDecision {
  const { rules, text, now } = input;
  const base: ModerationDecision = {
    action: null,
    deleteMessage: false,
    trigger: null,
    ruleLabel: '',
    matchedKeyword: null,
    warningsToAdd: 0,
    resultingWarnings: input.recentWarnings,
    escalated: false,
    muteUntil: null,
    explanation: '',
  };

  if (!rules.anti_spam_enabled || !normalizeText(text)) return base;

  const triggers: Trigger[] = [];

  if (rules.flood_enabled && input.floodCount > rules.flood_max_messages) {
    triggers.push({
      rule: 'flood',
      action: 'mute',
      label: `Flood control: more than ${rules.flood_max_messages} messages in ${rules.flood_window_seconds}s`,
      keyword: null,
    });
  }

  if (rules.links_enabled && containsLink(text)) {
    triggers.push({ rule: 'link', action: rules.link_action, label: 'Link filter: message contains a link', keyword: null });
  }

  if (rules.keywords_enabled) {
    const match = findMatchingKeyword(input.keywords, text);
    if (match) {
      triggers.push({
        rule: 'keyword',
        action: rules.keyword_action,
        label: `Keyword filter: matched "${match.term}"`,
        keyword: match.term,
      });
    }
  }

  if (triggers.length === 0) return base;

  // Strongest triggered action wins (ban > mute > warn > delete).
  const strongest = triggers.reduce((best, current) => (ACTION_PRIORITY[current.action] > ACTION_PRIORITY[best.action] ? current : best));
  let finalAction: ModerationAction = strongest.action;
  let warningsToAdd = 0;
  let resultingWarnings = input.recentWarnings;
  let escalated = false;

  if (finalAction === 'warn') {
    warningsToAdd = 1;
    resultingWarnings = input.recentWarnings + 1;
    if (resultingWarnings >= rules.warn_threshold) {
      escalated = true;
      finalAction = rules.warn_action;
    }
  }

  const deleteMessage = triggers.some((trigger) => trigger.action === 'delete') || finalAction === 'delete';
  const muteUntil =
    finalAction === 'mute' ? new Date(now.getTime() + rules.mute_duration_seconds * 1000) : null;

  const explanation = escalated
    ? `${strongest.label}. Warning threshold ${rules.warn_threshold} reached (${resultingWarnings}/${rules.warn_threshold}): ${ACTION_VERBS[finalAction]}.`
    : `${strongest.label}: ${ACTION_VERBS[finalAction]}.`;

  return {
    action: finalAction === 'warn' ? 'warn' : finalAction,
    deleteMessage,
    trigger: strongest.rule,
    ruleLabel: strongest.label,
    matchedKeyword: strongest.keyword,
    warningsToAdd,
    resultingWarnings,
    escalated,
    muteUntil,
    explanation,
  };
}

/** Replace supported placeholders in message templates for chat automation. */
export function renderMessageTemplate(
  template: string,
  values: { name?: string; username?: string; chat?: string },
): string {
  return template
    .replaceAll('{name}', values.name ?? 'there')
    .replaceAll('{username}', values.username ? `@${values.username}` : values.name ?? 'there')
    .replaceAll('{chat}', values.chat ?? 'this chat');
}
