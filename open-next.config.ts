import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// All workspace pages are dynamic and authenticated, so the default (no-op)
// incremental cache is sufficient. Nothing is cached across workspaces.
export default defineCloudflareConfig();
