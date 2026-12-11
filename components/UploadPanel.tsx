'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FolderUp,
  Link2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_QRC_FILES,
  ALL_QRC_FOLDERS,
  formatBytes,
  formatExactBytes,
  TOTAL_QRC_FILE_COUNT,
  type QrcFileNode,
} from '@/lib/qrc-catalog';
import {
  extractFilesFromDataTransfer,
  type IncomingUploadFile,
  type UnmatchedUploadItem,
} from '@/lib/file-matcher';
import type { StoredFileMeta } from '@/lib/storage';

export interface UploadReportEntry {
  nodeId: string;
  targetName: string;
  uploadedName: string;
  matchKind: 'exact-path' | 'exact-name' | 'normalized' | 'manual';
  expectedBytes: number;
  actualBytes: number;
}

export interface FailedUploadItem {
  id: string;
  targetNode: QrcFileNode;
  file: File;
  matchKind: StoredFileMeta['matchKind'];
  error: string;
}

interface UploadPanelProps {
  storedMetaMap: Record<string, StoredFileMeta>;
  allowNormalizedMatch: boolean;
  onToggleNormalizedMatch: (next: boolean) => void;
  skipAlreadyUploaded: boolean;
  onToggleSkipAlreadyUploaded: (next: boolean) => void;
  unmatchedQueue: UnmatchedUploadItem[];
  failedUploads: FailedUploadItem[];
  lastBatchReport: UploadReportEntry[];
  isProcessingUpload: boolean;
  uploadProgress: { completed: number; total: number; currentName?: string } | null;
  uploadError: string | null;
  onProcessIncomingFiles: (files: IncomingUploadFile[]) => Promise<void>;
  onAssignUnmatched: (unmatchedId: string, targetNodeId: string) => Promise<void>;
  onDismissUnmatched: (unmatchedId: string) => void;
  onRetryFailedAll: () => Promise<void>;
  onRetryFailedSingle: (failedId: string) => Promise<void>;
  onDismissFailed: (failedId: string) => void;
  onQuickUploadSingle: (node: QrcFileNode, file: File) => Promise<void>;
  onDeleteStoredFile: (nodeId: string) => Promise<void>;
  onClearAllFiles: () => Promise<void>;
  onOpenFile: (node: QrcFileNode) => void;
}

export function UploadPanel({
  storedMetaMap,
  allowNormalizedMatch,
  onToggleNormalizedMatch,
  skipAlreadyUploaded,
  onToggleSkipAlreadyUploaded,
  unmatchedQueue,
  failedUploads,
  lastBatchReport,
  isProcessingUpload,
  uploadProgress,
  uploadError,
  onProcessIncomingFiles,
  onAssignUnmatched,
  onDismissUnmatched,
  onRetryFailedAll,
  onRetryFailedSingle,
  onDismissFailed,
  onQuickUploadSingle,
  onDeleteStoredFile,
  onClearAllFiles,
  onOpenFile,
}: UploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const singleFileInputRef = useRef<HTMLInputElement>(null);
  const singleTargetNodeRef = useRef<QrcFileNode | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [checklistFilter, setChecklistFilter] = useState<'pending' | 'uploaded' | 'all'>('pending');
  const [checklistQuery, setChecklistQuery] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [manualSelections, setManualSelections] = useState<Record<string, string>>({});

  // Set non-standard folder selection attributes cleanly via DOM ref
  useEffect(() => {
    const input = folderInputRef.current;
    if (input) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
  }, []);

  const uploadedCount = Object.keys(storedMetaMap).length;
  const pendingCount = TOTAL_QRC_FILE_COUNT - uploadedCount;
  const progressPercent = Math.round((uploadedCount / TOTAL_QRC_FILE_COUNT) * 100);

  const totalStoredBytes = useMemo(
    () =>
      Object.values(storedMetaMap).reduce(
        (acc, meta) => acc + meta.actualBytes,
        0
      ),
    [storedMetaMap]
  );

  const groupedFoldersWithFiles = useMemo(() => {
    return ALL_QRC_FOLDERS.filter((folder) => folder.files.length > 0).map(
      (folder) => ({
        label: folder.id ? `QRC / ${folder.pathSegments.join(' / ')}` : 'QRC (Root)',
        files: folder.files,
      })
    );
  }, []);

  const filteredChecklist = useMemo(() => {
    const q = checklistQuery.trim().toLowerCase();
    return ALL_QRC_FILES.filter((node) => {
      const isUp = Boolean(storedMetaMap[node.id]);
      if (checklistFilter === 'pending' && isUp) return false;
      if (checklistFilter === 'uploaded' && !isUp) return false;
      if (!q) return true;
      return (
        node.name.toLowerCase().includes(q) ||
        node.folderDisplayPath.toLowerCase().includes(q)
      );
    });
  }, [checklistFilter, checklistQuery, storedMetaMap]);

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const inputEl = e.currentTarget;
    const files = Array.from(inputEl.files ?? []);
    if (files.length > 0) {
      const incoming: IncomingUploadFile[] = files
        .filter((f) => !f.name.startsWith('.'))
        .map((file) => ({
          file,
          relativePath:
            (file as File & { webkitRelativePath?: string })
              .webkitRelativePath || undefined,
        }));
      try {
        await onProcessIncomingFiles(incoming);
      } finally {
        inputEl.value = '';
      }
    } else {
      inputEl.value = '';
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const incoming = await extractFilesFromDataTransfer(e.dataTransfer);
    if (incoming.length > 0) {
      await onProcessIncomingFiles(incoming);
    }
  };

  const triggerSingleUpload = (node: QrcFileNode) => {
    singleTargetNodeRef.current = node;
    const input = singleFileInputRef.current;
    if (input) {
      input.accept =
        node.fileType === 'png'
          ? '.png,image/png,image/*'
          : '.pdf,application/pdf';
      input.value = '';
      input.click();
    }
  };

  const handleSingleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    const targetNode = singleTargetNodeRef.current;
    singleTargetNodeRef.current = null;
    if (file && targetNode) {
      try {
        await onQuickUploadSingle(targetNode, file);
      } finally {
        inputEl.value = '';
      }
    } else {
      inputEl.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Hidden Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.png,application/pdf,image/png,image/*"
        className="sr-only"
        onChange={handleFilesSelected}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="sr-only"
        onChange={handleFilesSelected}
      />
      <input
        ref={singleFileInputRef}
        type="file"
        className="sr-only"
        onChange={handleSingleFileChange}
      />

      {/* Progress Overview Card */}
      <section className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
              Upload QRC Files into App Storage
            </h2>
            <p className="mt-1 text-sm text-slate-600 max-w-2xl">
              Upload your PDFs and{' '}
              <span className="font-mono text-xs text-slate-800">
                ICAO Alphabets.png
              </span>
              . Files match automatically by exact filename and are saved
              directly inside the app files at{' '}
              <span className="font-mono text-xs text-slate-800">
                public/qrc-files/
              </span>{' '}
              so they are available to all users.
            </p>
          </div>
          <div className="sm:text-right shrink-0">
            <div className="font-mono text-2xl font-semibold text-[#0B1E3D] tabular-nums">
              {uploadedCount} / {TOTAL_QRC_FILE_COUNT}
            </div>
            <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {progressPercent}% ready · {formatBytes(totalStoredBytes)} stored
            </div>
          </div>
        </div>

        <div className="mt-4 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-[#0B1E3D] rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setIsDragging(false);
            }
          }}
          onDrop={handleDrop}
          className={`mt-5 rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
            isDragging
              ? 'border-[#0B1E3D] bg-[#0B1E3D]/5'
              : 'border-slate-300 bg-slate-50/70 hover:border-slate-400'
          }`}
        >
          <div className="mx-auto w-12 h-12 rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-[#0B1E3D]">
            <Upload className="w-6 h-6" aria-hidden="true" />
          </div>

          <p className="mt-3 text-base font-semibold text-slate-900">
            {isProcessingUpload
              ? uploadProgress && uploadProgress.total > 0
                ? `Uploading ${uploadProgress.completed} / ${uploadProgress.total} files into app storage...`
                : 'Saving files into app storage...'
              : 'Drop PDFs, PNG, or the entire QRC folder here'}
          </p>
          <p className="mt-1 text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
            {isProcessingUpload && uploadProgress?.currentName ? (
              <span className="font-mono text-xs text-slate-700 break-all">
                {uploadProgress.currentName}
              </span>
            ) : (
              <>
                Preserves double spaces, parentheses, and{' '}
                <span className="font-mono">.pdf.pdf</span> filenames during
                matching.
              </>
            )}
          </p>

          <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
            <button
              type="button"
              disabled={isProcessingUpload}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] px-5 py-2.5 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#142D57] active:scale-[0.99] transition-all disabled:opacity-60 whitespace-nowrap"
            >
              <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Select PDF / PNG Files</span>
            </button>

            <button
              type="button"
              disabled={isProcessingUpload}
              onClick={() => folderInputRef.current?.click()}
              className="min-h-[48px] px-5 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-slate-50 active:scale-[0.99] transition-all disabled:opacity-60 whitespace-nowrap"
            >
              <FolderUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Select QRC Folder</span>
            </button>
          </div>
        </div>

        {/* Upload Options: Normalized Fallback & Skip Already Uploaded */}
        <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs sm:text-sm text-slate-600">
              <span className="font-medium text-slate-800">
                Normalized filename fallback:
              </span>{' '}
              When exact match fails, match trimmed/collapsed spaces and case
              automatically.
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={allowNormalizedMatch}
              onClick={() => onToggleNormalizedMatch(!allowNormalizedMatch)}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors shrink-0 whitespace-nowrap ${
                allowNormalizedMatch
                  ? 'bg-[#0B1E3D] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>{allowNormalizedMatch ? 'Fallback On' : 'Exact Only'}</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="text-xs sm:text-sm text-slate-600">
              <span className="font-medium text-slate-800">
                Skip already uploaded files in batches:
              </span>{' '}
              When dropping the full QRC folder, upload only pending files and
              skip ones already saved.
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={skipAlreadyUploaded}
              onClick={() => onToggleSkipAlreadyUploaded(!skipAlreadyUploaded)}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors shrink-0 whitespace-nowrap ${
                skipAlreadyUploaded
                  ? 'bg-[#0B1E3D] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span>
                {skipAlreadyUploaded ? 'Skip Existing On' : 'Overwrite Existing'}
              </span>
            </button>
          </div>
        </div>

        {uploadError && (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{uploadError}</span>
          </div>
        )}
      </section>

      {/* Failed Uploads Recovery Queue */}
      {failedUploads.length > 0 && (
        <section className="bg-white rounded-2xl border border-red-300/90 p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-red-900 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                <span>
                  Interrupted Uploads ({failedUploads.length})
                </span>
              </h3>
              <p className="mt-0.5 text-sm text-slate-600">
                Your files are still queued in memory. Retry without selecting
                them again.
              </p>
            </div>

            <button
              type="button"
              disabled={isProcessingUpload}
              onClick={() => void onRetryFailedAll()}
              className="min-h-[44px] px-4 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#142D57] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Retry All ({failedUploads.length})</span>
            </button>
          </div>

          <div className="mt-4 divide-y divide-slate-200/80">
            {failedUploads.map((item) => (
              <div
                key={item.id}
                className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                    {item.targetNode.name}
                  </div>
                  <div className="mt-0.5 text-xs text-red-700">
                    {item.error}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isProcessingUpload}
                    onClick={() => void onRetryFailedSingle(item.id)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    disabled={isProcessingUpload}
                    onClick={() => onDismissFailed(item.id)}
                    aria-label={`Dismiss failed upload ${item.targetNode.name}`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Unmatched Queue: Manual Assignment */}
      {unmatchedQueue.length > 0 && (
        <section className="bg-white rounded-2xl border border-amber-300/90 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Unmatched Files ({unmatchedQueue.length})
              </h3>
              <p className="mt-0.5 text-sm text-slate-600">
                These uploaded files did not match a catalog filename. Assign
                each one manually to its target QRC slot below.
              </p>
            </div>
          </div>

          <div className="mt-4 divide-y divide-slate-200/80">
            {unmatchedQueue.map((item) => {
              const selectedTargetId =
                manualSelections[item.id] ?? item.suggestedNodeId ?? '';

              return (
                <div
                  key={item.id}
                  className="py-3.5 first:pt-0 last:pb-0 flex flex-col lg:flex-row lg:items-center gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                      {item.file.name}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                      {formatBytes(item.file.size)} ({formatExactBytes(item.file.size)})
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 lg:w-[460px] shrink-0">
                    <select
                      aria-label={`Select target QRC for ${item.file.name}`}
                      value={selectedTargetId}
                      onChange={(e) =>
                        setManualSelections((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                    >
                      <option value="">Choose target QRC node...</option>
                      {groupedFoldersWithFiles.map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.files.map((node) => {
                            const statusLabel = storedMetaMap[node.id]
                              ? '[Uploaded] '
                              : '[Pending] ';
                            return (
                              <option key={node.id} value={node.id}>
                                {statusLabel}
                                {node.name}
                              </option>
                            );
                          })}
                        </optgroup>
                      ))}
                    </select>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!selectedTargetId}
                        onClick={() => {
                          if (selectedTargetId) {
                            void onAssignUnmatched(item.id, selectedTargetId);
                          }
                        }}
                        className="flex-1 sm:flex-none min-h-[44px] px-4 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[#142D57] disabled:opacity-40 whitespace-nowrap"
                      >
                        <Link2 className="w-4 h-4" aria-hidden="true" />
                        <span>Assign</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onDismissUnmatched(item.id)}
                        aria-label={`Dismiss ${item.file.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Last Upload Summary */}
      {lastBatchReport.length > 0 && (
        <section className="bg-white rounded-2xl border border-emerald-200 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-emerald-800 font-semibold text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Last Upload Matched {lastBatchReport.length}{' '}
              {lastBatchReport.length === 1 ? 'File' : 'Files'}
            </span>
          </div>
          <ul className="mt-3 divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {lastBatchReport.map((entry) => {
              const sizeMatches = entry.actualBytes === entry.expectedBytes;
              return (
                <li
                  key={`${entry.nodeId}-${entry.uploadedName}`}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 whitespace-pre-wrap break-words">
                      {entry.targetName}
                    </span>
                    {entry.uploadedName !== entry.targetName && (
                      <span className="ml-2 text-slate-500">
                        from &ldquo;{entry.uploadedName}&rdquo;
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-slate-500 font-mono tabular-nums shrink-0">
                    <span>
                      {entry.matchKind === 'exact-path'
                        ? 'Exact path'
                        : entry.matchKind === 'exact-name'
                        ? 'Exact name'
                        : entry.matchKind === 'normalized'
                        ? 'Normalized'
                        : 'Manual'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={sizeMatches ? 'text-emerald-700' : 'text-amber-700'}>
                      {formatBytes(entry.actualBytes)}
                      {!sizeMatches && ` (exp. ${formatBytes(entry.expectedBytes)})`}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Catalog Checklist for Individual Upload / Replace / Remove */}
      <section className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200/80 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-base font-semibold text-slate-900">
              File Binding Checklist
            </h3>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setChecklistFilter('pending')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  checklistFilter === 'pending'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Pending ({pendingCount})
              </button>
              <button
                type="button"
                onClick={() => setChecklistFilter('uploaded')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  checklistFilter === 'uploaded'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Uploaded ({uploadedCount})
              </button>
              <button
                type="button"
                onClick={() => setChecklistFilter('all')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  checklistFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({TOTAL_QRC_FILE_COUNT})
              </button>
            </div>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={checklistQuery}
              onChange={(e) => setChecklistQuery(e.target.value)}
              placeholder="Filter checklist by filename or folder..."
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 bg-slate-50/70 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0B1E3D]"
            />
          </div>
        </div>

        {filteredChecklist.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {checklistFilter === 'pending' && pendingCount === 0
              ? 'All 53 QRC files are uploaded and stored locally.'
              : 'No matching files in this filter.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 max-h-[520px] overflow-y-auto">
            {filteredChecklist.map((node) => {
              const meta = storedMetaMap[node.id];
              const isUp = Boolean(meta);

              return (
                <div
                  key={node.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70"
                >
                  <button
                    type="button"
                    onClick={() => onOpenFile(node)}
                    className="flex-1 min-w-0 text-left py-1"
                  >
                    <div className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                      {node.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      {isUp ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Uploaded</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Pending</span>
                        </span>
                      )}
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="truncate max-w-[220px]">
                        {node.folderDisplayPath}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatBytes(meta ? meta.actualBytes : node.expectedBytes)}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => triggerSingleUpload(node)}
                      className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        isUp
                          ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          : 'bg-[#0B1E3D] text-white hover:bg-[#142D57]'
                      }`}
                    >
                      {isUp ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Replace</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Upload</span>
                        </>
                      )}
                    </button>

                    {isUp && (
                      <button
                        type="button"
                        onClick={() => void onDeleteStoredFile(node.id)}
                        title={`Remove ${node.name} from local storage`}
                        aria-label={`Remove ${node.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer Storage Reset */}
        {uploadedCount > 0 && (
          <div className="px-4 py-3.5 bg-slate-50 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              App files (public/qrc-files/): {uploadedCount} files ·{' '}
              {formatBytes(totalStoredBytes)}
            </span>

            {!confirmClearAll ? (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="min-h-[44px] px-3.5 rounded-xl text-xs font-medium text-red-700 hover:bg-red-50 inline-flex items-center justify-center gap-1.5 self-start sm:self-auto whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear All App Files</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-700 font-medium">
                  Remove all {uploadedCount} uploaded app files?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClearAll(false);
                    void onClearAllFiles();
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl bg-red-700 text-white text-xs font-medium hover:bg-red-800 whitespace-nowrap"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-100 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
