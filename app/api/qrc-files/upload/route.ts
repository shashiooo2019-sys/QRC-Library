import { NextRequest, NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/admin-auth';
import {
  MAX_QRC_UPLOAD_BYTES,
  saveFileToAppDirectory,
} from '@/lib/qrc-server-storage';
import type { StoredFileMeta } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_MATCH_KINDS = new Set<StoredFileMeta['matchKind']>([
  'exact-path',
  'exact-name',
  'normalized',
  'manual',
]);

interface BlobLikeUpload {
  arrayBuffer: () => Promise<ArrayBuffer>;
  name?: unknown;
}

function isBlobLike(value: unknown): value is BlobLikeUpload {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { arrayBuffer?: unknown }).arrayBuffer === 'function'
  );
}

function safeDecodeHeader(value: string | null): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseMatchKind(raw: string | null | undefined): StoredFileMeta['matchKind'] {
  if (raw && VALID_MATCH_KINDS.has(raw as StoredFileMeta['matchKind'])) {
    return raw as StoredFileMeta['matchKind'];
  }
  return 'manual';
}

export async function POST(req: NextRequest) {
  const auth = verifyBearerToken(req.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: 'Admin authentication is required to upload files.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Reject oversized bodies early before buffering in memory
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    // Allow small multipart envelope overhead when using multipart/form-data
    const maxAllowedHeaderBytes = MAX_QRC_UPLOAD_BYTES + 256 * 1024;
    if (Number.isFinite(declaredBytes) && declaredBytes > maxAllowedHeaderBytes) {
      return NextResponse.json(
        { error: 'File exceeds the 25 MB maximum upload limit.' },
        { status: 413, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  try {
    const contentType = (req.headers.get('content-type') || '').toLowerCase();
    let nodeId = '';
    let matchKind: StoredFileMeta['matchKind'] = 'manual';
    let originalUploadName = '';
    let buffer: Buffer;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const nodeIdRaw = formData.get('nodeId');
      const matchKindRaw = formData.get('matchKind');
      const uploaded = formData.get('file');

      if (typeof nodeIdRaw !== 'string' || !nodeIdRaw) {
        return NextResponse.json(
          { error: 'Target QRC file ID is required.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (!isBlobLike(uploaded)) {
        return NextResponse.json(
          { error: 'Uploaded file payload is missing or unreadable.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      nodeId = nodeIdRaw;
      matchKind = parseMatchKind(
        typeof matchKindRaw === 'string' ? matchKindRaw : undefined
      );
      originalUploadName =
        typeof uploaded.name === 'string' && uploaded.name.trim().length > 0
          ? uploaded.name
          : nodeId.split('/').pop() || nodeId;

      const arrayBuffer = await uploaded.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    } else {
      // Lightweight raw binary upload (avoids multipart boundary double-buffering)
      nodeId = safeDecodeHeader(req.headers.get('x-qrc-node-id')).trim();
      if (!nodeId) {
        return NextResponse.json(
          { error: 'Target QRC file ID is required.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      matchKind = parseMatchKind(req.headers.get('x-qrc-match-kind'));
      const headerFilename = safeDecodeHeader(
        req.headers.get('x-qrc-filename')
      ).trim();
      originalUploadName =
        headerFilename.length > 0
          ? headerFilename
          : nodeId.split('/').pop() || nodeId;

      const arrayBuffer = await req.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    }

    const saved = await saveFileToAppDirectory({
      nodeId,
      buffer,
      originalUploadName,
      matchKind,
    });

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.error },
        { status: saved.status, headers: { 'Cache-Control': 'no-store' } }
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
  } catch (err) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to process uploaded file.';
    return NextResponse.json(
      { error: detail },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
