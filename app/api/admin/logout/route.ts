import { NextRequest, NextResponse } from 'next/server';
import { revokeBearerToken } from '@/lib/admin-auth';

export async function POST(req: NextRequest) {
  revokeBearerToken(req.headers.get('authorization'));
  return NextResponse.json(
    { ok: true },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
