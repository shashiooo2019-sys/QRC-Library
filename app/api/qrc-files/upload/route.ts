import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/admin-auth';
import { saveFileToAppDirectory } from '@/lib/qrc-server-storage';
import type { StoredFileMeta } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_MATCH_KINDS = new Set<StoredFileMeta['matchKind']>([
  'exact-path',
  'exact-name',
  'normalized',
  'manual',
]);

export async function POST(req: NextRequest) {
  const auth = verifyBearerToken(req.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: 'Admin authentication is required to upload files.' },
      { status: 401 }
    );
  }

  try {
    const formData = await req.formData();
    const nodeId = formData.get('nodeId');
    const matchKindRaw = formData.get('matchKind');
    const uploaded = formData.get('file');

    if (typeof nodeId !== 'string' || !nodeId) {
      return NextResponse.json(
        { error: 'Target QRC file ID is required.' },
        { status: 400 }
      );
    }

    if (!(uploaded instanceof File)) {
      return NextResponse.json(
        { error: 'Uploaded file payload is missing.' },
        { status: 400 }
      );
    }

    const matchKind: StoredFileMeta['matchKind'] =
      typeof matchKindRaw === 'string' &&
      VALID_MATCH_KINDS.has(matchKindRaw as StoredFileMeta['matchKind'])
        ? (matchKindRaw as StoredFileMeta['matchKind'])
        : 'manual';

    const arrayBuffer = await uploaded.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const saved = await saveFileToAppDirectory({
      nodeId,
      buffer,
      originalUploadName: uploaded.name,
      matchKind,
    });

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.error },
        { status: saved.status }
      );
    }

    return NextResponse.json(
      {
        meta: saved.meta,
        relativeAppPath: saved.relativeAppPath,
      },
      {
        status: 201,
        headers: { 'Cache-Control': 'no-store' },
      }
    );
  } catch {
    return NextResponse.json(
      { error: 'Unable to process uploaded file.' },
      { status: 500 }
    );
  }
}
