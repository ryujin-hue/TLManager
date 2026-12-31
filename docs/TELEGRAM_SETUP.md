# Telegram setup

TLManager only manages chats where your bot is already a member and has the rights Telegram reports. You perform the bot creation and chat administration steps in Telegram yourself.

## 1. Create a bot

1. Open [@BotFather](https://t.me/BotFather) in Telegram and send `/newbot`.
2. Choose a name and a username. Copy the token (`123456789:AA...`). Treat it like a password.
3. In TLManager open **Bots** and paste the token. TLManager validates it with Telegram `getMe`, stores it encrypted (AES-256-GCM) and shows only the bot identity.

Never share the token in chat, screenshots or support requests. If it leaks, use `/revoke` in @BotFather, remove the bot in TLManager and connect the new token.

## 2. Add the bot to a group or channel

- **Group / supergroup**: open the group → Administrators → Add Admin → select your bot.
- **Channel**: open the channel → Manage Channel → Administrators → Add Admin → select your bot.
- Groups can also work with a non-admin bot, but management actions stay disabled until admin rights are granted.

## 3. Grant administrator permissions

Grant only what you need. TLManager checks each right before every action.

| Permission in Telegram | Used for |
| --- | --- |
| Delete messages | Moderation `delete`, manual message deletion |
| Restrict members | Ban, unban, mute, restore, automatic flood/warn escalation |
| Invite users | Approve or decline join requests |
| Pin messages (and post rights in channels) | Pin and unpin messages |
| Change chat info | Edit chat title and description |
| Post messages (channels) | Publish scheduled posts and broadcasts |
| Manage chat / Manage video chats / Manage topics | Not required by TLManager (shown in the permission snapshot only) |

Telegram limitations you will see in the UI:

- **Slow mode** cannot be changed through the Bot API. TLManager explains this on the chat page and offers no control.
- **Full member lists** are not exposed to bots. TLManager stores only administrators and users who send join requests.
- **Join requests** apply to supergroups and channels where join requests (approve new members) are enabled in Telegram.

## 4. Connect the chat in TLManager

1. Open **Chats** → **Connect a chat**.
2. Select the bot and enter the chat ID (for example `-1001234567890`) or public `@username`.
3. TLManager calls `getChat`, `getChatMember`, `getChatMemberCount` and `getChatAdministrators`. If the bot is not a member, it refuses to connect the chat.
4. The chat page shows the permission snapshot and enables only the controls that the bot can use.

Tip: to find a numeric chat ID, forward a message from the chat to @userinfobot, or use the `@username` for public chats.

## 5. Enable the webhook (moderation, auto-replies, join requests)

Automatic moderation, welcome/goodbye messages, automatic replies, join requests and permission-change alerts need Telegram updates. Webhook mode is used; polling is not implemented.

1. Deploy TLManager behind a public HTTPS URL and set `APP_URL` to it (for example `https://tlmanager.example.com`).
2. Open the bot page in TLManager and press **Enable webhook**.
3. TLManager generates a random secret, calls `setWebhook` with `https://<APP_URL>/api/telegram/webhook/<botId>`, the `secret_token` and the allowed updates (`message`, `edited_message`, `channel_post`, `my_chat_member`, `chat_join_request`), and stores only the SHA-256 hash of the secret.
4. Each incoming request must carry the `X-Telegram-Bot-Api-Secret-Token` header. TLManager compares it in constant time and rejects missing, wrong or malformed values with 401.
5. The bot page shows webhook health: local status, last received event and Telegram `getWebhookInfo` pending count and last error.

If `APP_URL` is not HTTPS, TLManager explains that Telegram requires HTTPS and does not call `setWebhook`.

## 6. Background jobs (scheduled messages, recurring posts, broadcasts)

Create a schedule that calls the worker every minute, for example:

```bash
curl -X POST "https://<APP_URL>/api/jobs/process" \
  -H "Authorization: Bearer <CRON_SECRET>"
```

See `docs/DEPLOYMENT.md` for host-specific cron examples.

## 7. What TLManager never does

- Never adds the bot to chats, promotes it or grants rights.
- Never bypasses Telegram permissions or rate limits.
- Never claims a message was delivered before Telegram confirms it.
- Never widens moderation beyond the rules you enable. All automatic rules are off by default.
