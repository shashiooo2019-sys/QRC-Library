'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCw,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  formatBytes,
  formatExactBytes,
  type QrcFileNode,
} from '@/lib/qrc-catalog';
import {
  getStoredFile,
  saveStoredFile,
  type StoredFileMeta,
} from '@/lib/storage';

interface PdfViewportLike {
  width: number;
  height: number;
}

interface PdfRenderTaskLike {
  promise: Promise<void>;
  cancel: () => void;
}

interface PdfPageLike {
  getViewport: (params: { scale: number }) => PdfViewportLike;
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewportLike;
  }) => PdfRenderTaskLike;
}

interface PdfDocumentLike {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPageLike>;
  destroy: () => Promise<void>;
}

interface DocumentViewerModalProps {
  file: QrcFileNode | null;
  storedMeta?: StoredFileMeta;
  isPinned: boolean;
  isAdmin: boolean;
  isUploading: boolean;
  uploadError: string | null;
  note: string;
  onClose: () => void;
  onTogglePin: (fileId: string) => void;
  onSaveNote: (fileId: string, note: string) => void;
  onUploadFileForNode: (node: QrcFileNode, uploadedFile: File) => Promise<void>;
  onDeleteStoredFile: (nodeId: string) => Promise<void>;
}

interface PdfPageCanvasProps {
  pdfDoc: PdfDocumentLike;
  pageNumber: number;
  zoom: number;
  containerWidth: number;
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  zoom,
  containerWidth,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderedKey, setRenderedKey] = useState<string>('');
  const currentKey = `${pageNumber}-${zoom}-${containerWidth}`;

  useEffect(() => {
    let cancelled = false;
    let renderTask: PdfRenderTaskLike | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(containerWidth - 32, 280);
        const fitScale = availableWidth / baseViewport.width;
        const effectiveScale = Math.min(Math.max(fitScale * zoom, 0.4), 4);
        const viewport = page.getViewport({ scale: effectiveScale });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
        if (!cancelled) {
          setRenderedKey(`${pageNumber}-${zoom}-${containerWidth}`);
        }
      } catch {
        // Ignore cancelled render tasks
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask && typeof renderTask.cancel === 'function') {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancel error
        }
      }
    };
  }, [pdfDoc, pageNumber, zoom, containerWidth]);

  const isRendering = renderedKey !== currentKey;

  return (
    <div className="relative flex flex-col items-center">
      <div className="relative bg-white shadow-md rounded-lg overflow-hidden border border-slate-200/80">
        <canvas ref={canvasRef} className="block" />
        {isRendering && (
          <div className="absolute inset-0 bg-white/70 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-[#0B1E3D] animate-spin" />
          </div>
        )}
      </div>
      <div className="mt-1.5 text-[11px] font-mono text-slate-400 tabular-nums">
        Page {pageNumber}
      </div>
    </div>
  );
}

interface DocumentViewerInnerProps {
  file: QrcFileNode;
  storedMeta?: StoredFileMeta;
  isPinned: boolean;
  isAdmin: boolean;
  isUploading: boolean;
  uploadError: string | null;
  note: string;
  onClose: () => void;
  onTogglePin: (fileId: string) => void;
  onSaveNote: (fileId: string, note: string) => void;
  onUploadFileForNode: (node: QrcFileNode, uploadedFile: File) => Promise<void>;
  onDeleteStoredFile: (nodeId: string) => Promise<void>;
}

function DocumentViewerInner({
  file,
  storedMeta,
  isPinned,
  isAdmin,
  isUploading,
  uploadError,
  note,
  onClose,
  onTogglePin,
  onSaveNote,
  onUploadFileForNode,
  onDeleteStoredFile,
}: DocumentViewerInnerProps) {
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const viewerContainerRef = useRef<HTMLDivElement>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const dragStartRef = useRef<{
    x: number;
    y: number;
    ox: number;
    oy: number;
  } | null>(null);
  const lastTapRef = useRef<number>(0);

  const isUploaded = Boolean(storedMeta);

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadingBlob, setLoadingBlob] = useState<boolean>(isUploaded);
  const [viewerError, setViewerError] = useState<string | null>(null);

  // PDF state
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentLike | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewAllPages, setViewAllPages] = useState(true);
  const [pdfFallbackIframe, setPdfFallbackIframe] = useState(false);
  const [containerWidth, setContainerWidth] = useState(800);

  // Shared zoom & image transform state
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPinching, setIsPinching] = useState(false);
  const [isDraggingPending, setIsDraggingPending] = useState(false);

  // Notes panel state
  const [showNotes, setShowNotes] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Measure viewer container width for crisp PDF fit-width rendering
  useEffect(() => {
    const el = viewerContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      setContainerWidth(Math.min(el.clientWidth, 1080));
    };
    updateWidth();

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Escape key & body scroll lock
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  // Load binary file from app files (/api/qrc-files/file) with IndexedDB offline fallback
  useEffect(() => {
    if (!storedMeta) return;

    let active = true;
    let createdUrl: string | null = null;
    let loadedPdf: PdfDocumentLike | null = null;

    const load = async () => {
      try {
        let blob: Blob | null = null;

        try {
          const res = await fetch(
            `/api/qrc-files/file?id=${encodeURIComponent(file.id)}&v=${storedMeta.uploadedAt}`,
            { cache: 'no-store' }
          );
          if (res.ok) {
            blob = await res.blob();
            // Cache downloaded copy locally for offline fallback
            void saveStoredFile({
              ...storedMeta,
              blob,
            }).catch(() => {});
          }
        } catch {
          // Offline — fall through to IndexedDB cache
        }

        if (!blob) {
          const cached = await getStoredFile(file.id);
          blob = cached?.blob ?? null;
        }

        if (!active) return;

        if (!blob) {
          setViewerError('This file could not be loaded from app storage.');
          setLoadingBlob(false);
          return;
        }

        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);

        if (file.fileType === 'pdf') {
          try {
            const pdfjsLib = await import('pdfjs-dist');
            pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
            const arrayBuffer = await blob.arrayBuffer();
            if (!active) return;
            const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
            loadedPdf = (await loadingTask.promise) as unknown as PdfDocumentLike;
            if (!active) {
              void loadedPdf.destroy();
              return;
            }
            setPdfDoc(loadedPdf);
            setNumPages(loadedPdf.numPages);
            setViewAllPages(loadedPdf.numPages <= 12);
          } catch {
            if (active) {
              setPdfFallbackIframe(true);
            }
          }
        }

        if (active) setLoadingBlob(false);
      } catch (err) {
        if (active) {
          setViewerError(
            err instanceof Error
              ? err.message
              : 'Unable to open this file from app storage.'
          );
          setLoadingBlob(false);
        }
      }
    };

    void load();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
      if (loadedPdf && typeof loadedPdf.destroy === 'function') {
        void loadedPdf.destroy();
      }
    };
  }, [file.id, file.fileType, storedMeta]);

  const handleDirectUpload = useCallback(
    async (selectedFile: File) => {
      await onUploadFileForNode(file, selectedFile);
    },
    [file, onUploadFileForNode]
  );

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoom;
      setIsPinching(true);
    } else if (e.touches.length === 1 && file.fileType === 'png') {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        if (zoom > 1.05) {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        } else {
          setZoom(2);
        }
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;

      if (zoom > 1) {
        dragStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          ox: pan.x,
          oy: pan.y,
        };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchStartDistRef.current;
      const nextZoom = Math.min(
        Math.max(pinchStartZoomRef.current * ratio, 0.5),
        4
      );
      setZoom(Number(nextZoom.toFixed(2)));
    } else if (
      e.touches.length === 1 &&
      dragStartRef.current &&
      file.fileType === 'png' &&
      zoom > 1
    ) {
      const dx = e.touches[0].clientX - dragStartRef.current.x;
      const dy = e.touches[0].clientY - dragStartRef.current.y;
      setPan({
        x: dragStartRef.current.ox + dx,
        y: dragStartRef.current.oy + dy,
      });
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
    dragStartRef.current = null;
    setIsPinching(false);
  };

  const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={file.name}
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/60 backdrop-blur-xs sm:p-4 lg:p-6"
    >
      {isAdmin && (
        <input
          ref={uploadInputRef}
          type="file"
          accept={
            file.fileType === 'png'
              ? '.png,image/png,image/*'
              : '.pdf,application/pdf'
          }
          className="sr-only"
          onChange={async (e) => {
            const inputEl = e.currentTarget;
            const picked = inputEl.files?.[0];
            if (picked) {
              try {
                await handleDirectUpload(picked);
              } finally {
                inputEl.value = '';
              }
            } else {
              inputEl.value = '';
            }
          }}
        />
      )}

      <div className="flex-1 flex flex-col bg-white sm:rounded-2xl shadow-2xl overflow-hidden max-w-6xl w-full mx-auto">
        {/* Viewer Top Header */}
        <header className="px-3 sm:px-5 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-white shrink-0">
          <div className="min-w-0 flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isUploaded
                  ? 'bg-[#0B1E3D] text-white'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {file.fileType === 'png' ? (
                <ImageIcon className="w-4 h-4" aria-hidden="true" />
              ) : (
                <FileText className="w-4 h-4" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 whitespace-pre-wrap break-words line-clamp-2 sm:line-clamp-1">
                {file.name}
              </h2>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span className="font-mono uppercase shrink-0">
                  {file.fileType}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums shrink-0">
                  {formatBytes(
                    storedMeta ? storedMeta.actualBytes : file.expectedBytes
                  )}
                </span>
                {file.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200/80 text-[11px] font-medium text-slate-700"
                  >
                    <Tag className="w-2.5 h-2.5 shrink-0 opacity-70" aria-hidden="true" />
                    <span>{tag}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onTogglePin(file.id)}
              aria-label={isPinned ? 'Unpin QRC' : 'Pin QRC'}
              aria-pressed={isPinned}
              title={isPinned ? 'Unpin QRC' : 'Pin QRC'}
              className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors ${
                isPinned
                  ? 'text-amber-600 bg-amber-50'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              <Star
                className="w-5 h-5"
                fill={isPinned ? 'currentColor' : 'none'}
              />
            </button>

            <button
              type="button"
              onClick={() => setShowNotes((prev) => !prev)}
              aria-label="Toggle agent notes"
              aria-pressed={showNotes}
              title="Agent Notes"
              className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl transition-colors relative ${
                showNotes
                  ? 'bg-[#0B1E3D] text-white'
                  : note.trim()
                  ? 'text-[#0B1E3D] bg-slate-100'
                  : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              <StickyNote className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Viewer Controls Toolbar (when uploaded) */}
        {isUploaded && blobUrl && (
          <div className="px-3 sm:px-5 py-2 border-b border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Number(Math.max(0.5, z - 0.25).toFixed(2)))
                }
                aria-label="Zoom out"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
              >
                <ZoomOut className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title="Reset zoom to fit"
                className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 font-mono text-xs tabular-nums text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {Math.round(zoom * 100)}%
              </button>

              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Number(Math.min(3.5, z + 0.25).toFixed(2)))
                }
                aria-label="Zoom in"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
              >
                <ZoomIn className="w-4 h-4" />
              </button>

              {file.fileType === 'png' && (
                <>
                  <button
                    type="button"
                    onClick={() => setRotation((r) => (r + 90) % 360)}
                    aria-label="Rotate image 90 degrees"
                    title="Rotate 90°"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setRotation(0);
                      setPan({ x: 0, y: 0 });
                    }}
                    aria-label="Fit to screen"
                    title="Reset view"
                    className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Fit</span>
                  </button>
                </>
              )}

              {file.fileType === 'pdf' && numPages > 1 && !pdfFallbackIframe && (
                <div className="flex items-center gap-1 ml-1 pl-2 border-l border-slate-200">
                  <button
                    type="button"
                    onClick={() => setViewAllPages((v) => !v)}
                    title={
                      viewAllPages
                        ? 'Switch to single page view'
                        : 'Switch to scroll all pages'
                    }
                    className={`min-h-[40px] px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                      viewAllPages
                        ? 'bg-[#0B1E3D] border-[#0B1E3D] text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">
                      {viewAllPages ? 'All Pages' : 'Single'}
                    </span>
                  </button>

                  {!viewAllPages && (
                    <>
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() =>
                          setCurrentPage((p) => Math.max(1, p - 1))
                        }
                        aria-label="Previous page"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>

                      <span className="px-1.5 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {currentPage} / {numPages}
                      </span>

                      <button
                        type="button"
                        disabled={currentPage >= numPages}
                        onClick={() =>
                          setCurrentPage((p) => Math.min(numPages, p + 1))
                        }
                        aria-label="Next page"
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  title="Replace stored file"
                  className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden md:inline">Replace</span>
                </button>
              )}

              {storedMeta?.driveWebViewLink && (
                <a
                  href={storedMeta.driveWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open public Google Drive copy"
                  className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Drive</span>
                </a>
              )}

              <a
                href={`/api/qrc-files/file?id=${encodeURIComponent(file.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Open Tab</span>
              </a>

              <a
                href={`/api/qrc-files/file?id=${encodeURIComponent(file.id)}&download=1`}
                download={file.name}
                className="min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden md:inline">Download</span>
              </a>
            </div>
          </div>
        )}

        {/* Main Content Area + Optional Notes Panel */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div
            ref={viewerContainerRef}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="flex-1 min-h-0 overflow-auto bg-slate-100/90 relative"
          >
            {/* Pending Upload Placeholder State */}
            {!isUploaded && (
              <div
                onDragOver={(e) => {
                  if (!isAdmin) return;
                  e.preventDefault();
                  setIsDraggingPending(true);
                }}
                onDragLeave={() => setIsDraggingPending(false)}
                onDrop={(e) => {
                  if (!isAdmin) return;
                  e.preventDefault();
                  setIsDraggingPending(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) {
                    void handleDirectUpload(dropped);
                  }
                }}
                className="min-h-full flex items-center justify-center p-5 sm:p-8"
              >
                <div
                  className={`max-w-lg w-full bg-white rounded-2xl border p-6 sm:p-8 transition-colors ${
                    isAdmin && isDraggingPending
                      ? 'border-[#0B1E3D] ring-2 ring-[#0B1E3D]/20'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center">
                    {isAdmin ? (
                      <Upload className="w-6 h-6" aria-hidden="true" />
                    ) : (
                      <FileText className="w-6 h-6" aria-hidden="true" />
                    )}
                  </div>

                  <h3 className="mt-4 text-lg font-semibold text-slate-900">
                    {isAdmin ? 'File Not Uploaded Yet' : 'Document Not Yet Available'}
                  </h3>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                    {isAdmin
                      ? 'This quick-reference card is indexed in your QRC tree and ready to bind. Upload the file now to save it inside the app files (public/qrc-files/) and make it immediately viewable for all users.'
                      : 'This quick-reference card is listed in the QRC catalog, but its file has not been attached by an administrator yet.'}
                  </p>

                  <dl className="mt-5 pt-4 border-t border-slate-100 space-y-2.5 text-xs">
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <dt className="text-slate-500 shrink-0">
                        Expected Filename
                      </dt>
                      <dd className="font-mono text-slate-900 whitespace-pre-wrap break-all sm:text-right">
                        {file.name}
                      </dd>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                      <dt className="text-slate-500 shrink-0">Library Folder</dt>
                      <dd className="text-slate-800 sm:text-right">
                        QRC Library
                      </dd>
                    </div>
                    {file.tags.length > 0 && (
                      <div className="flex flex-col sm:flex-row sm:justify-between gap-1">
                        <dt className="text-slate-500 shrink-0">Tags</dt>
                        <dd className="text-slate-800 sm:text-right">
                          {file.tags.join(', ')}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Expected Size</dt>
                      <dd className="font-mono tabular-nums text-slate-800">
                        {formatBytes(file.expectedBytes)} (
                        {formatExactBytes(file.expectedBytes)})
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Format</dt>
                      <dd className="font-mono uppercase text-slate-800">
                        {file.fileType}
                      </dd>
                    </div>
                  </dl>

                  {isAdmin && (
                    <div className="mt-6 flex flex-col gap-2.5">
                      {uploadError && (
                        <div
                          role="alert"
                          className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
                        >
                          <AlertCircle
                            className="w-4 h-4 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>{uploadError}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => uploadInputRef.current?.click()}
                        className="w-full min-h-[48px] px-5 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#142D57] active:scale-[0.99] transition-all disabled:opacity-60"
                      >
                        {isUploading ? (
                          <Loader2
                            className="w-4 h-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Upload className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>
                          {isUploading
                            ? 'Uploading into app files...'
                            : 'Upload this file'}
                        </span>
                      </button>
                      <p className="text-center text-xs text-slate-400">
                        Or drag and drop the file directly onto this card
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Loading State */}
            {isUploaded && loadingBlob && (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center gap-3 text-slate-500">
                <Loader2 className="w-6 h-6 text-[#0B1E3D] animate-spin" />
                <span className="text-sm">
                  Loading document from local storage...
                </span>
              </div>
            )}

            {/* Error State */}
            {isUploaded && !loadingBlob && viewerError && (
              <div className="p-8 text-center">
                <p className="text-sm text-red-700 font-medium">{viewerError}</p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="mt-4 min-h-[44px] px-4 rounded-xl bg-[#0B1E3D] text-white text-sm font-medium"
                  >
                    Re-upload this file
                  </button>
                )}
              </div>
            )}

            {/* Uploaded PDF Viewer via PDF.js Canvas */}
            {isUploaded &&
              !loadingBlob &&
              !viewerError &&
              file.fileType === 'pdf' &&
              pdfDoc &&
              !pdfFallbackIframe && (
                <div className="p-4 sm:p-6 flex flex-col items-center gap-5">
                  {viewAllPages ? (
                    pageNumbers.map((pageNum) => (
                      <PdfPageCanvas
                        key={pageNum}
                        pdfDoc={pdfDoc}
                        pageNumber={pageNum}
                        zoom={zoom}
                        containerWidth={containerWidth}
                      />
                    ))
                  ) : (
                    <PdfPageCanvas
                      pdfDoc={pdfDoc}
                      pageNumber={currentPage}
                      zoom={zoom}
                      containerWidth={containerWidth}
                    />
                  )}
                </div>
              )}

            {/* Uploaded PDF Native Fallback */}
            {isUploaded &&
              !loadingBlob &&
              !viewerError &&
              file.fileType === 'pdf' &&
              pdfFallbackIframe &&
              blobUrl && (
                <div className="h-full min-h-[480px] flex flex-col">
                  <iframe
                    src={blobUrl}
                    title={file.name}
                    className="flex-1 w-full border-0 bg-white"
                  />
                </div>
              )}

            {/* Uploaded Image Viewer (ICAO Alphabets.png) */}
            {isUploaded &&
              !loadingBlob &&
              !viewerError &&
              file.fileType === 'png' &&
              blobUrl && (
                <div className="min-h-full w-full flex items-center justify-center p-4 sm:p-6 select-none overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={blobUrl}
                    alt={file.name}
                    draggable={false}
                    style={{
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                      transition: isPinching
                        ? 'none'
                        : 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
                    }}
                    className="max-w-full max-h-[75vh] object-contain rounded-lg shadow-sm bg-white"
                  />
                </div>
              )}
          </div>

          {/* Collapsible Agent Notes Side/Bottom Panel */}
          {showNotes && (
            <aside className="border-t lg:border-t-0 lg:border-l border-slate-200 bg-white lg:w-80 shrink-0 p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Agent Field Notes
                </h3>
                <button
                  type="button"
                  onClick={() => setShowNotes(false)}
                  aria-label="Close notes panel"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <textarea
                value={note}
                onChange={(e) => onSaveNote(file.id, e.target.value)}
                rows={5}
                placeholder="Add quick gate/check-in reminders for this QRC (saved locally)..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0B1E3D] resize-none"
              />

              <div className="text-xs text-slate-500">
                Notes save automatically to this browser.
              </div>

              {isAdmin && isUploaded && (
                <div className="mt-auto pt-3 border-t border-slate-100">
                  {!confirmRemove ? (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(true)}
                      className="w-full min-h-[44px] px-3 rounded-xl text-xs font-medium text-red-700 hover:bg-red-50 inline-flex items-center justify-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove File from App</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRemove(false);
                          void onDeleteStoredFile(file.id);
                        }}
                        className="flex-1 min-h-[44px] rounded-xl bg-red-700 text-white text-xs font-medium hover:bg-red-800"
                      >
                        Confirm Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(false)}
                        className="min-h-[44px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

export function DocumentViewerModal(props: DocumentViewerModalProps) {
  if (!props.file) return null;
  const resetKey = `${props.file.id}-${props.storedMeta?.uploadedAt ?? 'pending'}`;
  return <DocumentViewerInner key={resetKey} {...props} file={props.file} />;
}
