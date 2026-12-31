import { z } from 'zod';

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(10),
});

const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10),
  BOT_TOKEN_ENCRYPTION_KEY: z.string().min(16),
  APP_URL: z.string().url(),
  CRON_SECRET: z.string().min(16),
});

export type PublicEnv = z.infer<typeof publicSchema>;
export type ServerEnv = z.infer<typeof serverSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
}

/** Public Supabase configuration (safe for the browser). */
export function getPublicEnv(): PublicEnv {
  const parsed = publicSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
  if (!parsed.success) {
    throw new Error(`Missing or invalid public environment variables: ${formatIssues(parsed.error)}`);
  }
  return parsed.data;
}

/** Server-only secrets. Never import this module from client components. */
export function getServerEnv(): ServerEnv {
  const parsed = serverSchema.safeParse({
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    BOT_TOKEN_ENCRYPTION_KEY: process.env.BOT_TOKEN_ENCRYPTION_KEY,
    APP_URL: process.env.APP_URL,
    CRON_SECRET: process.env.CRON_SECRET,
  });
  if (!parsed.success) {
    throw new Error(`Missing or invalid server environment variables: ${formatIssues(parsed.error)}`);
  }
  return parsed.data;
}

export function getAppUrl(): string {
  const url = getServerEnv().APP_URL;
  return url.replace(/\/+$/, '');
}

/** True when all required variables are present. Used only for status display. */
export function envStatus(): { publicOk: boolean; serverOk: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const key of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
    if (!process.env[key]) missing.push(key);
  }
  let serverOk = true;
  for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'BOT_TOKEN_ENCRYPTION_KEY', 'APP_URL', 'CRON_SECRET']) {
    if (!process.env[key]) {
      missing.push(key);
      serverOk = false;
    }
  }
  return { publicOk: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY), serverOk, missing };
}
