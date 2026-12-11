'use client';

import React from 'react';
import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react';
import {
  getFolderFilesRecursive,
  QRC_ROOT,
  type QrcFolderNode,
} from '@/lib/qrc-catalog';
import type { StoredFileMeta } from '@/lib/storage';

interface FolderTreeSidebarProps {
  currentFolderId: string;
  expandedFolderIds: Set<string>;
  storedMetaMap: Record<string, StoredFileMeta>;
  onSelectFolder: (folderId: string) => void;
  onToggleExpand: (folderId: string) => void;
}

export function FolderTreeSidebar({
  currentFolderId,
  expandedFolderIds,
  storedMetaMap,
  onSelectFolder,
  onToggleExpand,
}: FolderTreeSidebarProps) {
  const renderNode = (folder: QrcFolderNode, depth: number) => {
    const isSelected = currentFolderId === folder.id;
    const isExpanded = expandedFolderIds.has(folder.id);
    const hasSubfolders = folder.folders.length > 0;
    const allFiles = getFolderFilesRecursive(folder);
    const uploadedCount = allFiles.filter((f) => Boolean(storedMetaMap[f.id])).length;
    const totalCount = allFiles.length;
    const isComplete = uploadedCount === totalCount && totalCount > 0;

    return (
      <div key={folder.id || 'root'}>
        <div
          className={`flex items-center rounded-xl transition-colors ${
            isSelected
              ? 'bg-[#0B1E3D] text-white'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
          style={{ paddingLeft: `${depth * 14 + 4}px` }}
        >
          {hasSubfolders ? (
            <button
              type="button"
              onClick={() => onToggleExpand(folder.id)}
              aria-label={isExpanded ? `Collapse ${folder.name}` : `Expand ${folder.name}`}
              aria-expanded={isExpanded}
              className={`min-h-[44px] min-w-[32px] flex items-center justify-center rounded-lg shrink-0 ${
                isSelected ? 'text-white/80 hover:text-white' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              {isExpanded ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
            </button>
          ) : (
            <span className="w-8 shrink-0" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => onSelectFolder(folder.id)}
            className="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-2 pr-3 text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              {isSelected || (hasSubfolders && isExpanded) ? (
                <FolderOpen
                  className={`w-4 h-4 shrink-0 ${
                    isSelected ? 'text-white' : 'text-[#0B1E3D]'
                  }`}
                  aria-hidden="true"
                />
              ) : (
                <Folder
                  className={`w-4 h-4 shrink-0 ${
                    isSelected ? 'text-white' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span className="text-sm font-medium truncate">{folder.name}</span>
            </span>

            <span
              className={`font-mono text-xs tabular-nums shrink-0 ${
                isSelected
                  ? 'text-white/80'
                  : isComplete
                  ? 'text-emerald-700 font-medium'
                  : 'text-slate-400'
              }`}
            >
              {uploadedCount}/{totalCount}
            </span>
          </button>
        </div>

        {hasSubfolders && isExpanded && (
          <div className="mt-0.5 space-y-0.5">
            {folder.folders.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <nav aria-label="QRC folder hierarchy" className="space-y-1">
      {renderNode(QRC_ROOT, 0)}
    </nav>
  );
}
