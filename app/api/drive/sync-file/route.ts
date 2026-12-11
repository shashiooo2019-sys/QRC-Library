import { NextRequest, NextResponse } from 'next/server';
import {
  DriveApiError,
  extractGoogleBearerToken,
  uploadQrcNodeToDrive,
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
    const body = (await req.json()) as {
      nodeId?: unknown;
      parentFolderId?: unknown;
      rootFolderName?: unknown;
      overwrite?: unknown;
      makePublic?: unknown;
    };

    if (typeof body.nodeId !== 'string' || !body.nodeId) {
      return NextResponse.json(
        { error: 'Target QRC file ID is required.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const result = await uploadQrcNodeToDrive({
      accessToken: token,
      nodeId: body.nodeId,
      parentFolderId:
        typeof body.parentFolderId === 'string'
          ? body.parentFolderId
          : undefined,
      rootFolderName:
        typeof body.rootFolderName === 'string'
          ? body.rootFolderName
          : undefined,
      overwrite: body.overwrite === true,
      makePublic: body.makePublic === true,
    });

    return NextResponse.json(result, {
      status: result.status === 'created' ? 201 : 200,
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
      { error: 'Unable to save file to Google Drive.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
