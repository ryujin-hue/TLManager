import { FEATURES, RIGHT_LABELS, type BotRights, type FeatureRequirement } from '@/lib/telegram/permissions';

export interface ChatPermissionRow {
  is_admin?: boolean;
  can_manage_chat?: boolean;
  can_delete_messages?: boolean;
  can_restrict_members?: boolean;
  can_promote_members?: boolean;
  can_change_info?: boolean;
  can_invite_users?: boolean;
  can_pin_messages?: boolean;
  can_post_messages?: boolean;
  can_edit_messages?: boolean;
  can_manage_video_chats?: boolean;
  can_manage_topics?: boolean;
}

/** Convert a stored chat_permissions row (possibly partial) to BotRights. */
export function toRights(row: ChatPermissionRow | null | undefined): BotRights {
  return {
    isAdmin: row?.is_admin === true,
    canManageChat: row?.can_manage_chat === true,
    canDeleteMessages: row?.can_delete_messages === true,
    canRestrictMembers: row?.can_restrict_members === true,
    canPromoteMembers: row?.can_promote_members === true,
    canChangeInfo: row?.can_change_info === true,
    canInviteUsers: row?.can_invite_users === true,
    canPinMessages: row?.can_pin_messages === true,
    canPostMessages: row?.can_post_messages === true,
    canEditMessages: row?.can_edit_messages === true,
    canManageVideoChats: row?.can_manage_video_chats === true,
    canManageTopics: row?.can_manage_topics === true,
  };
}

/** Human-readable list of missing permissions for a feature. */
export function findMissingForFeature(rights: ChatPermissionRow, feature: FeatureRequirement): string[] {
  const resolved = toRights(rights);
  return feature.requires.filter((key) => !resolved[key]).map((key) => RIGHT_LABELS[key]);
}

export { FEATURES };
