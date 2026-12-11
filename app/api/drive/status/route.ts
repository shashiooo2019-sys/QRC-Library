import { NextRequest, NextResponse } from 'next/server';
import {
  DriveApiError,
  extractGoogleBearerToken,
  listSyncedQrcFilesInDrive,
} from '@/lib/google-drive-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const token = extractGoogleBearerToken(req.headers.get('authorization'));
  if (!token) {
    return NextResponse.json(
      { error: 'Google Drive sign-in is required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const rootFolderName =
      req.nextUrl.searchParams.get('rootFolderName') || undefined;
    const status = await listSyncedQrcFilesInDrive(token, rootFolderName);
    return NextResponse.json(status, {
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
      { error: 'Unable to check Google Drive status.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
