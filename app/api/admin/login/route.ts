import { NextRequest, NextResponse } from 'next/server';
import {
  checkLoginRateLimit,
  clearFailedLogins,
  isSetupRequired,
  issueAdminSessionToken,
  recordFailedLogin,
  verifyAdminCredentials,
} from '@/lib/admin-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getClientKey(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.headers.get('x-real-ip') || 'local';
}

export async function POST(req: NextRequest) {
  try {
    if (isSetupRequired()) {
      return NextResponse.json(
        { error: 'Admin setup is required before signing in.' },
        { status: 409 }
      );
    }

    const clientKey = getClientKey(req);
    const rate = checkLoginRateLimit(clientKey);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed sign-in attempts. Please wait ${rate.retryAfterSeconds ?? 60} seconds and try again.`,
        },
        { status: 429 }
      );
    }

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

    const verified = verifyAdminCredentials(body.username, body.password);
    if (!verified.valid || !verified.canonicalUsername) {
      recordFailedLogin(clientKey);
      return NextResponse.json(
        { error: 'Invalid username or password.' },
        { status: 401 }
      );
    }

    clearFailedLogins(clientKey);
    const session = issueAdminSessionToken(verified.canonicalUsername);

    return NextResponse.json(
      {
        token: session.token,
        expiresAt: session.expiresAt,
        username: verified.canonicalUsername,
      },
      {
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
