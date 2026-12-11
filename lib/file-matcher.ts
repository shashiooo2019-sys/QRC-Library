import { ALL_QRC_FILES, type QrcFileNode } from './qrc-catalog';

export type MatchKind = 'exact-path' | 'exact-name' | 'normalized';

export interface IncomingUploadFile {
  file: File;
  relativePath?: string;
}

export interface MatchedUploadItem {
  file: File;
  relativePath?: string;
  targetNode: QrcFileNode;
  matchKind: MatchKind;
}

export interface UnmatchedUploadItem {
  id: string;
  file: File;
  relativePath?: string;
  suggestedNodeId: string | null;
}

export interface BatchMatchResult {
  matched: MatchedUploadItem[];
  unmatched: UnmatchedUploadItem[];
}

/**
 * Normalize a filename for fallback matching:
 * - trim outer whitespace
 * - collapse repeated internal spaces ("PDF  QRC" -> "PDF QRC")
 * - collapse duplicate .pdf.pdf suffix -> .pdf
 * - normalize case to lowercase
 */
export function normalizeFilename(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\.pdf\.pdf$/i, '.pdf')
    .toLowerCase();
}

/**
 * Loose token normalization for suggesting manual matches on unmatched files.
 */
function tokenize(name: string): string[] {
  return normalizeFilename(name)
    .replace(/\.(pdf|png)$/i, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 2);
}

function suggestClosestNode(filename: string): string | null {
  const inputTokens = new Set(tokenize(filename));
  if (inputTokens.size === 0) return null;

  let bestId: string | null = null;
  let bestScore = 0;

  for (const node of ALL_QRC_FILES) {
    const candidateTokens = tokenize(node.name);
    let overlap = 0;
    for (const token of candidateTokens) {
      if (inputTokens.has(token)) overlap++;
    }
    const score = overlap / Math.max(inputTokens.size, candidateTokens.length, 1);
    if (score > bestScore && score >= 0.35) {
      bestScore = score;
      bestId = node.id;
    }
  }

  return bestId;
}

function stripLeadingQrcPath(rawPath: string): string {
  const normalizedSlashes = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalizedSlashes.split('/').filter(Boolean);
  const qrcIndex = parts.findIndex((segment) => segment.toLowerCase() === 'qrc');
  if (qrcIndex >= 0) {
    return parts.slice(qrcIndex + 1).join('/');
  }
  return parts.join('/');
}

/**
 * Matches uploaded files against the 53-node QRC catalog.
 * Priority:
 * 1. Exact relative path beneath QRC/ (when a folder is dropped/selected)
 * 2. Exact filename (preserving double spaces, parentheses, .pdf.pdf)
 * 3. Normalized filename fallback (if allowNormalized is enabled)
 */
export function matchUploadedFiles(
  incoming: IncomingUploadFile[],
  options: { allowNormalized: boolean }
): BatchMatchResult {
  const byExactId = new Map<string, QrcFileNode>();
  const byExactName = new Map<string, QrcFileNode>();
  const byNormalizedName = new Map<string, QrcFileNode[]>();

  for (const node of ALL_QRC_FILES) {
    byExactId.set(node.id, node);
    byExactName.set(node.name, node);

    const norm = normalizeFilename(node.name);
    const list = byNormalizedName.get(norm) ?? [];
    list.push(node);
    byNormalizedName.set(norm, list);
  }

  const matched: MatchedUploadItem[] = [];
  const unmatched: UnmatchedUploadItem[] = [];

  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i];
    const file = item.file;
    const rawRel = item.relativePath || (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';

    // 1. Exact path match beneath QRC/
    if (rawRel) {
      const stripped = stripLeadingQrcPath(rawRel);
      const exactPathNode = byExactId.get(stripped);
      if (exactPathNode) {
        matched.push({
          file,
          relativePath: rawRel,
          targetNode: exactPathNode,
          matchKind: 'exact-path',
        });
        continue;
      }
    }

    // 2. Exact filename match
    const exactNameNode = byExactName.get(file.name);
    if (exactNameNode) {
      matched.push({
        file,
        relativePath: rawRel || undefined,
        targetNode: exactNameNode,
        matchKind: 'exact-name',
      });
      continue;
    }

    // 3. Normalized/trimmed fallback match
    if (options.allowNormalized) {
      const normKey = normalizeFilename(file.name);
      const candidates = byNormalizedName.get(normKey);
      if (candidates && candidates.length === 1) {
        matched.push({
          file,
          relativePath: rawRel || undefined,
          targetNode: candidates[0],
          matchKind: 'normalized',
        });
        continue;
      }
    }

    unmatched.push({
      id: `${Date.now()}-${i}-${file.name}`,
      file,
      relativePath: rawRel || undefined,
      suggestedNodeId: suggestClosestNode(file.name),
    });
  }

  return { matched, unmatched };
}

/**
 * Recursively extracts files from a drag-and-drop DataTransfer,
 * supporting both individual dropped files and entire nested folders.
 */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer
): Promise<IncomingUploadFile[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const results: IncomingUploadFile[] = [];

  const readEntry = async (
    entry: FileSystemEntry,
    parentPath: string
  ): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      await new Promise<void>((resolve) => {
        fileEntry.file(
          (file) => {
            const relPath = parentPath ? `${parentPath}/${file.name}` : file.name;
            results.push({ file, relativePath: relPath });
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const nextParent = parentPath ? `${parentPath}/${entry.name}` : entry.name;

      const readAllChunks = async (): Promise<FileSystemEntry[]> => {
        const entries: FileSystemEntry[] = [];
        while (true) {
          const chunk = await new Promise<FileSystemEntry[]>((resolve) => {
            reader.readEntries(
              (batch) => resolve(batch),
              () => resolve([])
            );
          });
          if (chunk.length === 0) break;
          entries.push(...chunk);
        }
        return entries;
      };

      const children = await readAllChunks();
      for (const child of children) {
        await readEntry(child, nextParent);
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const webkitItem = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntry | null;
    };
    if (typeof webkitItem.webkitGetAsEntry === 'function') {
      const entry = webkitItem.webkitGetAsEntry();
      if (entry) {
        usedEntries = true;
        await readEntry(entry, '');
      }
    }
  }

  if (!usedEntries && dataTransfer.files.length > 0) {
    for (const file of Array.from(dataTransfer.files)) {
      results.push({
        file,
        relativePath:
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          undefined,
      });
    }
  }

  // Filter out OS hidden metadata files such as .DS_Store / Thumbs.db
  return results.filter(
    ({ file }) =>
      !file.name.startsWith('.') &&
      file.name.toLowerCase() !== 'thumbs.db' &&
      file.name.toLowerCase() !== 'desktop.ini'
  );
}
