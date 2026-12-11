import { NextRequest, NextResponse } from 'next/server';
import { resolveCatalogFileById } from '@/lib/qrc-catalog';
import { readPublicDriveManifest } from '@/lib/drive-manifest-storage';
import { fetchPublicDriveFileBuffer } from '@/lib/google-drive-server';
import { readFileFromAppDirectory } from '@/lib/qrc-server-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildContentDisposition(
  filename: string,
  asAttachment: boolean
): string {
  const mode = asAttachment ? 'attachment' : 'inline';
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
  const encodedUtf8 = encodeURIComponent(filename);
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const nodeId = searchParams.get('id');
  const download = searchParams.get('download') === '1';

  if (!nodeId) {
    return NextResponse.json(
      { error: 'File ID is required.' },
      { status: 400 }
    );
  }

  const catalogNode = resolveCatalogFileById(nodeId);
  if (!catalogNode) {
    return NextResponse.json(
      { error: 'Unknown QRC file ID.' },
      { status: 404 }
    );
  }

  const found = await readFileFromAppDirectory(catalogNode.id);
  if (found) {
    return new NextResponse(new Uint8Array(found.buffer), {
      status: 200,
      headers: {
        'Content-Type': found.mimeType,
        'Content-Length': String(found.buffer.length),
        'Content-Disposition': buildContentDisposition(found.node.name, download),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Fallback: fetch from the app's published public Google Drive mirror
  const manifest = await readPublicDriveManifest();
  const driveEntry = manifest.files[catalogNode.id];
  if (driveEntry?.isPublic && driveEntry.driveFileId) {
    const remote = await fetchPublicDriveFileBuffer(
      driveEntry.driveFileId,
      catalogNode.fileType
    );
    if (remote) {
      return new NextResponse(new Uint8Array(remote.buffer), {
        status: 200,
        headers: {
          'Content-Type': remote.mimeType,
          'Content-Length': String(remote.buffer.length),
          'Content-Disposition': buildContentDisposition(
            catalogNode.name,
            download
          ),
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }
  }

  return NextResponse.json(
    { error: 'File has not been uploaded to app storage yet.' },
    { status: 404 }
  );
}
