import { NextRequest, NextResponse } from 'next/server';
import {
  DriveApiError,
  ensureQrcFolderHierarchy,
  extractGoogleBearerToken,
} from '@/lib/google-drive-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const token = extractGoogleBearerToken(req.headers.get('authorization'));
  if (!token) {
    return NextResponse.json(
      { error: 'Google Drive sign-in is required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    let makePublic = false;
    let rootFolderName: string | undefined;
    try {
      const body = (await req.json()) as {
        makePublic?: unknown;
        rootFolderName?: unknown;
      };
      makePublic = body?.makePublic === true;
      if (typeof body?.rootFolderName === 'string') {
        rootFolderName = body.rootFolderName;
      }
    } catch {
      // Empty body is valid
    }

    const hierarchy = await ensureQrcFolderHierarchy(token, {
      makePublic,
      rootFolderName,
    });
    return NextResponse.json(hierarchy, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err) {
    if (err instanceof DriveApiError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(
      { error: 'Unable to create QRC folders in Google Drive.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
