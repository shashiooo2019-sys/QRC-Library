import { NextRequest, NextResponse } from 'next/server';
import {
  claimFirstRunAdmin,
  issueAdminSessionToken,
} from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      username?: unknown;
      password?: unknown;
    };

    if (
      typeof body?.username !== 'string' ||
      typeof body?.password !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Username and password are required.' },
        { status: 400 }
      );
    }

    const result = claimFirstRunAdmin(body.username, body.password);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status }
      );
    }

    const session = issueAdminSessionToken(result.username);
    return NextResponse.json(
      {
        token: session.token,
        expiresAt: session.expiresAt,
        username: result.username,
      },
      {
        status: 201,
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Invalid request body.' },
      { status: 400 }
    );
  }
}
