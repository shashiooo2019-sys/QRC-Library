import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/admin-auth';
import {
  clearAllFilesFromAppDirectory,
  deleteFileFromAppDirectory,
  listAppStoredFilesMeta,
} from '@/lib/qrc-server-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const files = await listAppStoredFilesMeta();
    return NextResponse.json(
      { files, storagePath: 'public/qrc-files' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Unable to read app file catalog.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = verifyBearerToken(req.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: 'Admin authentication is required.' },
      { status: 401 }
    );
  }

  const { searchParams } = new URL(req.url);
  const clearAll = searchParams.get('all') === 'true';
  const nodeId = searchParams.get('id');

  try {
    if (clearAll) {
      await clearAllFilesFromAppDirectory();
      return NextResponse.json(
        { ok: true },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (!nodeId) {
      return NextResponse.json(
        { error: 'File ID is required.' },
        { status: 400 }
      );
    }

    const deleted = await deleteFileFromAppDirectory(nodeId);
    if (!deleted) {
      return NextResponse.json(
        { error: 'Unknown QRC file ID.' },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { ok: true, id: nodeId },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      { error: 'Failed to remove file from app storage.' },
      { status: 500 }
    );
  }
}
