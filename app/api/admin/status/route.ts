import { NextRequest, NextResponse } from 'next/server';
import { isSetupRequired, verifyBearerToken } from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = verifyBearerToken(req.headers.get('authorization'));
  return NextResponse.json(
    {
      setupRequired: isSetupRequired(),
      authenticated: auth.valid,
      username: auth.valid ? auth.payload.sub : null,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
