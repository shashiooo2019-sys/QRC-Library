'use client';

import React, { useRef } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  Image as ImageIcon,
  Star,
  StickyNote,
  Tag,
  Upload,
} from 'lucide-react';
import {
  formatBytes,
  formatExactBytes,
  type QrcFileNode,
} from '@/lib/qrc-catalog';
import type { StoredFileMeta } from '@/lib/storage';

interface FileListRowProps {
  file: QrcFileNode;
  storedMeta?: StoredFileMeta;
  isPinned: boolean;
  hasNote: boolean;
  isAdmin: boolean;
  activeTag?: string | null;
  showFolderPath?: boolean;
  onOpen: (file: QrcFileNode) => void;
  onTogglePin: (fileId: string) => void;
  onQuickUpload: (file: QrcFileNode, uploadedFile: File) => void | Promise<void>;
}

export function FileListRow({
  file,
  storedMeta,
  isPinned,
  hasNote,
  isAdmin,
  activeTag = null,
  showFolderPath = false,
  onOpen,
  onTogglePin,
  onQuickUpload,
}: FileListRowProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isUploaded = Boolean(storedMeta);

  const handleQuickFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const inputEl = e.currentTarget;
    const selected = inputEl.files?.[0];
    if (selected) {
      try {
        await onQuickUpload(file, selected);
      } finally {
        inputEl.value = '';
      }
    } else {
      inputEl.value = '';
    }
  };

  return (
    <div className="group flex items-stretch border-b border-slate-200/80 last:border-b-0 bg-white hover:bg-slate-50/90 transition-colors duration-150">
      <button
        type="button"
        onClick={() => onOpen(file)}
        className="flex-1 min-w-0 flex items-center gap-3.5 px-4 py-3.5 text-left min-h-[60px] active:bg-slate-100/80 transition-colors"
      >
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
            isUploaded
              ? 'bg-[#0B1E3D] text-white'
              : 'bg-slate-100 text-slate-500'
          }`}
        >
          {file.fileType === 'png' ? (
            <ImageIcon className="w-5 h-5" aria-hidden="true" />
          ) : (
            <FileText className="w-5 h-5" aria-hidden="true" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="text-[15px] font-medium text-slate-900 leading-snug whitespace-pre-wrap break-words">
            {file.name}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            {isUploaded ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAdmin ? 'Uploaded' : 'Available'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAdmin ? 'Pending Upload' : 'Not Uploaded'}</span>
              </span>
            )}

            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono uppercase text-[11px] text-slate-600">
              {file.fileType}
            </span>

            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              className="font-mono tabular-nums text-slate-500"
              title={`Expected: ${formatExactBytes(file.expectedBytes)}${
                storedMeta
                  ? ` | Stored: ${formatExactBytes(storedMeta.actualBytes)}`
                  : ''
              }`}
            >
              {formatBytes(storedMeta ? storedMeta.actualBytes : file.expectedBytes)}
            </span>

            {file.tags.length > 0 && (
              <span className="inline-flex flex-wrap items-center gap-1">
                {file.tags.map((tag) => {
                  const isHighlighted = activeTag === tag;
                  return (
                    <span
                      key={tag}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-medium leading-tight ${
                        isHighlighted
                          ? 'bg-[#0B1E3D]/10 border-[#0B1E3D]/25 text-[#0B1E3D]'
                          : 'bg-slate-100/90 border-slate-200/80 text-slate-700'
                      }`}
                    >
                      <Tag className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                      <span>{tag}</span>
                    </span>
                  );
                })}
              </span>
            )}

            {showFolderPath && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="text-slate-500 truncate max-w-[200px] sm:max-w-[320px]">
                  {file.folderDisplayPath}
                </span>
              </>
            )}

            {hasNote && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 text-slate-700">
                  <StickyNote className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Note</span>
                </span>
              </>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center pr-2 shrink-0">
        {isAdmin && !isUploaded && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={file.fileType === 'png' ? '.png,image/png,image/*' : '.pdf,application/pdf'}
              className="sr-only"
              onChange={handleQuickFileChange}
              aria-label={`Upload ${file.name}`}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              title="Upload this file"
              aria-label={`Upload ${file.name}`}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-[#0B1E3D] hover:bg-slate-100 active:scale-95 transition-all"
            >
              <Upload className="w-[18px] h-[18px]" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => onTogglePin(file.id)}
          title={isPinned ? 'Unpin QRC' : 'Pin QRC'}
          aria-label={isPinned ? `Unpin ${file.name}` : `Pin ${file.name}`}
          aria-pressed={isPinned}
          className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-all active:scale-95 ${
            isPinned
              ? 'text-amber-600 hover:bg-amber-50'
              : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Star
            className="w-[18px] h-[18px]"
            fill={isPinned ? 'currentColor' : 'none'}
          />
        </button>

        <button
          type="button"
          onClick={() => onOpen(file)}
          aria-label={`Open ${file.name}`}
          className="hidden sm:flex min-h-[44px] min-w-[36px] items-center justify-center rounded-xl text-slate-400 group-hover:text-slate-700 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
