import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/admin-auth';
import { FILE_BY_ID } from '@/lib/qrc-catalog';
import { readPublicDriveManifest } from '@/lib/drive-manifest-storage';
import {
  clearAllFilesFromAppDirectory,
  deleteFileFromAppDirectory,
  listAppStoredFilesMeta,
} from '@/lib/qrc-server-storage';
import type { StoredFileMeta } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [localFiles, driveManifest] = await Promise.all([
      listAppStoredFilesMeta(),
      readPublicDriveManifest(),
    ]);

    const mergedFiles: Record<string, StoredFileMeta> = { ...localFiles };
    let publicDriveCount = 0;

    for (const [nodeId, driveEntry] of Object.entries(driveManifest.files)) {
      const catalogNode = FILE_BY_ID[nodeId];
      if (!catalogNode) continue;
      if (driveEntry.isPublic) {
        publicDriveCount += 1;
      }

      const existing = mergedFiles[nodeId];
      if (existing) {
        mergedFiles[nodeId] = {
          ...existing,
          driveFileId: driveEntry.driveFileId,
          driveWebViewLink: driveEntry.webViewLink,
          drivePublic: driveEntry.isPublic,
        };
      } else if (driveEntry.isPublic) {
        // Make public Google Drive files available in deployed app even if local file is absent
        mergedFiles[nodeId] = {
          id: catalogNode.id,
          actualBytes: driveEntry.size ?? catalogNode.expectedBytes,
          mimeType: catalogNode.mimeType,
          uploadedAt: driveEntry.modifiedTime
            ? Date.parse(driveEntry.modifiedTime) || driveManifest.updatedAt
            : driveManifest.updatedAt,
          originalUploadName: catalogNode.name,
          matchKind: 'exact-name',
          driveFileId: driveEntry.driveFileId,
          driveWebViewLink: driveEntry.webViewLink,
          drivePublic: true,
        };
      }
    }

    return NextResponse.json(
      {
        files: mergedFiles,
        storagePath: 'public/qrc-files',
        driveManifest: {
          rootFolderUrl: driveManifest.rootFolderUrl,
          rootIsPublic: driveManifest.rootIsPublic,
          publicCount: publicDriveCount,
          updatedAt: driveManifest.updatedAt,
        },
      },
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
