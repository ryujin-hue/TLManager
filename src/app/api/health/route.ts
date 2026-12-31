import { NextResponse } from 'next/server';
import { envStatus } from '@/lib/env';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse> {
  const status = envStatus();
  const healthy = status.publicOk && status.serverOk;
  return NextResponse.json(
    {
      ok: healthy,
      time: new Date().toISOString(),
      checks: {
        publicEnv: status.publicOk ? 'configured' : 'missing',
        serverEnv: status.serverOk ? 'configured' : 'missing',
      },
    },
    { status: healthy ? 200 : 503 },
  );
}
