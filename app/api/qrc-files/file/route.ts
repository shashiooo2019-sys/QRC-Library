import { NextRequest, NextResponse } from 'next/server';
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

  const found = await readFileFromAppDirectory(nodeId);
  if (!found) {
    return NextResponse.json(
      { error: 'File has not been uploaded to app storage yet.' },
      { status: 404 }
    );
  }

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
