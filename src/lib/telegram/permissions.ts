import type { TelegramChatMember } from './types';

export interface BotRights {
  isAdmin: boolean;
  canManageChat: boolean;
  canDeleteMessages: boolean;
  canRestrictMembers: boolean;
  canPromoteMembers: boolean;
  canChangeInfo: boolean;
  canInviteUsers: boolean;
  canPinMessages: boolean;
  canPostMessages: boolean;
  canEditMessages: boolean;
  canManageVideoChats: boolean;
  canManageTopics: boolean;
}

export type RightKey = keyof BotRights;

export interface PermissionSnapshotInput {
  workspace_id: string;
  chat_id: string;
  is_admin: boolean;
  can_manage_chat: boolean;
  can_delete_messages: boolean;
  can_restrict_members: boolean;
  can_promote_members: boolean;
  can_change_info: boolean;
  can_invite_users: boolean;
  can_pin_messages: boolean;
  can_post_messages: boolean;
  can_edit_messages: boolean;
  can_manage_video_chats: boolean;
  can_manage_topics: boolean;
}

/** Extract bot administrator rights from a getChatMember response. */
export function extractRights(member: TelegramChatMember): BotRights {
  const isAdmin = member.status === 'creator' || member.status === 'administrator';
  const isCreator = member.status === 'creator';
  return {
    isAdmin,
    // The creator has every right; administrators carry explicit flags.
    canManageChat: isCreator || member.can_manage_chat === true,
    canDeleteMessages: isCreator || member.can_delete_messages === true,
    canRestrictMembers: isCreator || member.can_restrict_members === true,
    canPromoteMembers: isCreator || member.can_promote_members === true,
    canChangeInfo: isCreator || member.can_change_info === true,
    canInviteUsers: isCreator || member.can_invite_users === true,
    canPinMessages: isCreator || member.can_pin_messages === true,
    canPostMessages: isCreator || member.can_post_messages === true,
    canEditMessages: isCreator || member.can_edit_messages === true,
    canManageVideoChats: isCreator || member.can_manage_video_chats === true,
    canManageTopics: isCreator || member.can_manage_topics === true,
  };
}

export function rightsToSnapshot(workspaceId: string, chatId: string, rights: BotRights): PermissionSnapshotInput {
  return {
    workspace_id: workspaceId,
    chat_id: chatId,
    is_admin: rights.isAdmin,
    can_manage_chat: rights.canManageChat,
    can_delete_messages: rights.canDeleteMessages,
    can_restrict_members: rights.canRestrictMembers,
    can_promote_members: rights.canPromoteMembers,
    can_change_info: rights.canChangeInfo,
    can_invite_users: rights.canInviteUsers,
    can_pin_messages: rights.canPinMessages,
    can_post_messages: rights.canPostMessages,
    can_edit_messages: rights.canEditMessages,
    can_manage_video_chats: rights.canManageVideoChats,
    can_manage_topics: rights.canManageTopics,
  };
}

export function snapshotToRights(row: Omit<PermissionSnapshotInput, 'workspace_id' | 'chat_id'>): BotRights {
  return {
    isAdmin: row.is_admin,
    canManageChat: row.can_manage_chat,
    canDeleteMessages: row.can_delete_messages,
    canRestrictMembers: row.can_restrict_members,
    canPromoteMembers: row.can_promote_members,
    canChangeInfo: row.can_change_info,
    canInviteUsers: row.can_invite_users,
    canPinMessages: row.can_pin_messages,
    canPostMessages: row.can_post_messages,
    canEditMessages: row.can_edit_messages,
    canManageVideoChats: row.can_manage_video_chats,
    canManageTopics: row.can_manage_topics,
  };
}

export const RIGHT_LABELS: Record<RightKey, string> = {
  isAdmin: 'Chat administrator',
  canManageChat: 'Manage chat',
  canDeleteMessages: 'Delete messages',
  canRestrictMembers: 'Restrict members',
  canPromoteMembers: 'Promote members',
  canChangeInfo: 'Change chat info',
  canInviteUsers: 'Invite users and approve join requests',
  canPinMessages: 'Pin messages',
  canPostMessages: 'Post messages (channels)',
  canEditMessages: 'Edit messages (channels)',
  canManageVideoChats: 'Manage video chats',
  canManageTopics: 'Manage topics',
};

export interface FeatureRequirement {
  key: string;
  label: string;
  description: string;
  requires: RightKey[];
  chats: Array<'group' | 'supergroup' | 'channel'>;
}

export const FEATURES: FeatureRequirement[] = [
  {
    key: 'connect',
    label: 'Connect and view chat details',
    description: 'The bot must be present in the chat. Administrator rights are needed for full details.',
    requires: [],
    chats: ['group', 'supergroup', 'channel'],
  },
  {
    key: 'delete_messages',
    label: 'Delete messages',
    description: 'Delete messages posted in the chat (bots can delete their own messages in groups without admin rights within 48 hours).',
    requires: ['canDeleteMessages'],
    chats: ['group', 'supergroup', 'channel'],
  },
  {
    key: 'restrict_members',
    label: 'Restrict, mute, ban and unban members',
    description: 'Mute, restrict, ban and unban members. Posting from the bot is required for mute permissions.',
    requires: ['canRestrictMembers'],
    chats: ['group', 'supergroup', 'channel'],
  },
  {
    key: 'pin_messages',
    label: 'Pin and unpin messages',
    description: 'Pin or unpin messages in the chat.',
    requires: ['canPinMessages'],
    chats: ['group', 'supergroup', 'channel'],
  },
  {
    key: 'change_info',
    label: 'Change title and description',
    description: 'Update the chat title and description.',
    requires: ['canChangeInfo'],
    chats: ['group', 'supergroup', 'channel'],
  },
  {
    key: 'join_requests',
    label: 'Review join requests',
    description: 'Approve or decline pending join requests. Requires invite-user rights and join requests enabled in Telegram.',
    requires: ['canInviteUsers'],
    chats: ['supergroup', 'channel'],
  },
  {
    key: 'post_messages',
    label: 'Publish and schedule posts',
    description: 'Post messages to channels and pin or edit channel posts.',
    requires: ['canPostMessages'],
    chats: ['channel'],
  },
  {
    key: 'moderation',
    label: 'Moderation and auto-replies',
    description: 'Delete messages, warn, mute or ban members automatically as configured.',
    requires: ['canDeleteMessages', 'canRestrictMembers'],
    chats: ['group', 'supergroup'],
  },
  {
    key: 'welcome',
    label: 'Welcome and goodbye messages',
    description: 'Post welcome and goodbye messages (the bot can always reply to service messages it receives).',
    requires: [],
    chats: ['group', 'supergroup'],
  },
];

export function missingRights(rights: BotRights, required: RightKey[]): RightKey[] {
  return required.filter((key) => !rights[key]);
}

export function rightsForFeature(featureKey: string): RightKey[] {
  return FEATURES.find((feature) => feature.key === featureKey)?.requires ?? [];
}

/** Human-readable explanation of what is missing for a feature. */
export function explainMissing(rights: BotRights, featureKey: string): string[] {
  return missingRights(rights, rightsForFeature(featureKey)).map((key) => RIGHT_LABELS[key]);
}
