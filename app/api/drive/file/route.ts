import { NextRequest, NextResponse } from 'next/server';
import {
  DriveApiError,
  extractGoogleBearerToken,
  trashDriveFile,
} from '@/lib/google-drive-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest) {
  const token = extractGoogleBearerToken(req.headers.get('authorization'));
  if (!token) {
    return NextResponse.json(
      { error: 'Google Drive sign-in is required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const fileId = req.nextUrl.searchParams.get('fileId');
  if (!fileId) {
    return NextResponse.json(
      { error: 'Google Drive file ID is required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    await trashDriveFile(token, fileId);
    return NextResponse.json(
      { ok: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    if (err instanceof DriveApiError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return NextResponse.json(
      { error: 'Unable to remove file from Google Drive.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
