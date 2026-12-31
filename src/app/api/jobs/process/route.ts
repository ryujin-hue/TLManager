import { NextResponse, type NextRequest } from 'next/server';
import { envStatus } from '@/lib/env';
import { safeEqualHex, sha256Hex } from '@/lib/crypto';
import { processJobs, runRetentionCleanup } from '@/lib/jobs/worker';
import { redactSecrets } from '@/lib/crypto';
import { errorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return false;
  return safeEqualHex(sha256Hex(token), sha256Hex(secret));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const status = envStatus();
  if (!status.publicOk || !status.serverOk) {
    return NextResponse.json({ ok: false, error: 'server not configured' }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const limitParam = Number(request.nextUrl.searchParams.get('limit') ?? '10');
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(Math.floor(limitParam), 25)) : 10;

  try {
    const summary = await processJobs(limit);
    let cleanup: Awaited<ReturnType<typeof runRetentionCleanup>> | { error: string };
    try {
      cleanup = await runRetentionCleanup();
    } catch (error) {
      cleanup = { error: redactSecrets(errorMessage(error)) };
    }
    return NextResponse.json({ ok: true, summary, cleanup });
  } catch (error) {
    return NextResponse.json({ ok: false, error: redactSecrets(errorMessage(error)) }, { status: 500 });
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: false, error: 'method not allowed' }, { status: 405 });
}
