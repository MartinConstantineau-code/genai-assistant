import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Loader2,
  MousePointer2,
  StickyNote,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AnnotationColor, DocumentAnnotation } from '../types';
import { ANNOTATION_COLORS } from '../services/pdfExport';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type ToolMode = 'select' | 'highlight' | 'note';

interface PdfAnnotationViewerProps {
  pdfBytes: Uint8Array;
  annotations: DocumentAnnotation[];
  activePage: number;
  onPageChange: (page: number) => void;
  selectedAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: Omit<DocumentAnnotation, 'id' | 'createdAt'>) => void;
  onUpdateAnnotationNote: (id: string, note: string) => void;
  onDeleteAnnotation: (id: string) => void;
}

interface PendingDraft {
  kind: 'highlight' | 'note';
  color: AnnotationColor;
  page: number;
  x: number;
  y: number;
  width?: number;
  height?: number;
}

const COLOR_ORDER: AnnotationColor[] = ['amber', 'teal', 'rose', 'sky'];

export const PdfAnnotationViewer: React.FC<PdfAnnotationViewerProps> = ({
  pdfBytes,
  annotations,
  activePage,
  onPageChange,
  selectedAnnotationId,
  onSelectAnnotation,
  onAddAnnotation,
  onUpdateAnnotationNote,
  onDeleteAnnotation,
}) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1.1);
  const [tool, setTool] = useState<ToolMode>('highlight');
  const [color, setColor] = useState<AnnotationColor>('amber');
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  // Drawing state for highlight box
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  // Composer state for newly placed highlight or sticky note
  const [pendingDraft, setPendingDraft] = useState<PendingDraft | null>(null);
  const [draftNote, setDraftNote] = useState('');

  // Inline edit state for selected existing annotation
  const [editingNote, setEditingNote] = useState('');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const annotationIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    annotations.forEach((a, idx) => map.set(a.id, idx + 1));
    return map;
  }, [annotations]);

  const pageAnnotations = useMemo(
    () => annotations.filter((a) => a.page === activePage),
    [annotations, activePage]
  );

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedAnnotationId) ?? null,
    [annotations, selectedAnnotationId]
  );

  useEffect(() => {
    setEditingNote(selectedAnnotation?.note ?? '');
  }, [selectedAnnotation?.id, selectedAnnotation?.note]);

  // Load PDF document from local Uint8Array bytes
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;
    setLoadingPdf(true);
    setRenderError(null);

    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);

    const task = pdfjsLib.getDocument({ data: copy });
    task.promise
      .then((doc) => {
        if (cancelled) {
          void task.destroy();
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        if (activePage > doc.numPages) onPageChange(1);
        setLoadingPdf(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : 'Could not render PDF');
          setLoadingPdf(false);
        }
      });

    return () => {
      cancelled = true;
      void loadedDoc?.cleanup();
      void task.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfBytes]);

  // Render active page to canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    const clampedPage = Math.max(1, Math.min(activePage, pdfDoc.numPages));
    let cancelled = false;

    const renderPage = async () => {
      try {
        renderTaskRef.current?.cancel();
      } catch {
        // ignore cancellation
      }
      try {
        const page = await pdfDoc.getPage(clampedPage);
        if (cancelled || !canvasRef.current) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const displayViewport = page.getViewport({ scale: zoom });
        const renderViewport = page.getViewport({ scale: zoom * dpr });

        const canvas = canvasRef.current;
        canvas.width = Math.round(renderViewport.width);
        canvas.height = Math.round(renderViewport.height);
        canvas.style.width = `${Math.round(displayViewport.width)}px`;
        canvas.style.height = `${Math.round(displayViewport.height)}px`;

        setCanvasDims({
          width: Math.round(displayViewport.width),
          height: Math.round(displayViewport.height),
        });

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const task = page.render({ canvasContext: ctx, viewport: renderViewport, canvas });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          setRenderError('Failed to render PDF page.');
        }
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
      try {
        renderTaskRef.current?.cancel();
      } catch {
        // ignore
      }
    };
  }, [pdfDoc, activePage, zoom]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (tool === 'select') {
      onSelectAnnotation(null);
      return;
    }
    const pt = getNormalizedPoint(e);
    if (!pt) return;

    if (tool === 'note') {
      e.preventDefault();
      onSelectAnnotation(null);
      setPendingDraft({
        kind: 'note',
        color,
        page: activePage,
        x: pt.x,
        y: pt.y,
      });
      setDraftNote('');
      return;
    }

    if (tool === 'highlight') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      onSelectAnnotation(null);
      setPendingDraft(null);
      setDragStart(pt);
      setDragCurrent(pt);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart || tool !== 'highlight') return;
    const pt = getNormalizedPoint(e);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!dragStart || !dragCurrent || tool !== 'highlight') return;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const width = Math.abs(dragCurrent.x - dragStart.x);
    const height = Math.abs(dragCurrent.y - dragStart.y);

    setDragStart(null);
    setDragCurrent(null);

    // Ignore accidental tiny clicks (< 1.5% of page width or < 0.8% height)
    if (width < 0.015 || height < 0.008) return;

    setPendingDraft({
      kind: 'highlight',
      color,
      page: activePage,
      x,
      y,
      width,
      height,
    });
    setDraftNote('');
  };

  const savePendingDraft = () => {
    if (!pendingDraft) return;
    onAddAnnotation({
      kind: pendingDraft.kind,
      color: pendingDraft.color,
      page: pendingDraft.page,
      x: pendingDraft.x,
      y: pendingDraft.y,
      width: pendingDraft.width,
      height: pendingDraft.height,
      note: draftNote.trim(),
    });
    setPendingDraft(null);
    setDraftNote('');
  };

  const activeDragRect =
    dragStart && dragCurrent
      ? {
          x: Math.min(dragStart.x, dragCurrent.x),
          y: Math.min(dragStart.y, dragCurrent.y),
          width: Math.abs(dragCurrent.x - dragStart.x),
          height: Math.abs(dragCurrent.y - dragStart.y),
        }
      : null;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Annotation & Navigation Toolbar */}
      <div
        className="px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0"
        style={{
          backgroundColor: 'var(--nova-surface)',
          borderColor: 'var(--nova-border)',
        }}
      >
        {/* Tool selector */}
        <div className="flex items-center gap-2 flex-wrap">
          <div
            role="group"
            aria-label="PDF annotation tool"
            className="inline-flex p-0.5 rounded-lg border text-xs font-medium"
            style={{
              backgroundColor: 'var(--nova-bg)',
              borderColor: 'var(--nova-border)',
            }}
          >
            {(
              [
                { id: 'select', label: 'View', Icon: MousePointer2 },
                { id: 'highlight', label: 'Highlight', Icon: Highlighter },
                { id: 'note', label: 'Note', Icon: StickyNote },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTool(id);
                  setPendingDraft(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                style={{
                  backgroundColor:
                    tool === id ? 'var(--nova-primary-container)' : 'transparent',
                  color:
                    tool === id ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
                }}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Color swatches */}
          <div className="inline-flex items-center gap-1.5" role="group" aria-label="Annotation color">
            {COLOR_ORDER.map((c) => {
              const info = ANNOTATION_COLORS[c];
              const active = color === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  title={`${info.label} highlight`}
                  aria-label={`${info.label} color`}
                  aria-pressed={active}
                  className="w-5 h-5 rounded-full transition-transform cursor-pointer flex items-center justify-center"
                  style={{
                    backgroundColor: info.strokeHex,
                    transform: active ? 'scale(1.15)' : 'scale(1)',
                    boxShadow: active ? '0 0 0 2px var(--nova-surface), 0 0 0 3.5px var(--nova-text)' : 'none',
                  }}
                >
                  {active && <Check className="w-3 h-3 text-white stroke-[3]" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Page & Zoom controls */}
        <div className="flex items-center gap-1.5 text-xs">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={activePage <= 1}
              onClick={() => onPageChange(Math.max(1, activePage - 1))}
              title="Previous page"
              className="p-1.5 rounded-lg border disabled:opacity-40 hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 tabular-nums font-medium whitespace-nowrap">
              {numPages > 0 ? `${activePage} / ${numPages}` : '—'}
            </span>
            <button
              type="button"
              disabled={activePage >= numPages}
              onClick={() => onPageChange(Math.min(numPages, activePage + 1))}
              title="Next page"
              className="p-1.5 rounded-lg border disabled:opacity-40 hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <span style={{ color: 'var(--nova-border)' }}>|</span>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
              title="Zoom out"
              className="p-1.5 rounded-lg border hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="w-10 text-center tabular-nums" style={{ color: 'var(--nova-muted)' }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
              title="Zoom in"
              className="p-1.5 rounded-lg border hover:bg-black/5 cursor-pointer"
              style={{ borderColor: 'var(--nova-border)', color: 'var(--nova-text)' }}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Draft Composer for New Highlight / Sticky Note */}
      {pendingDraft && (
        <div
          className="px-3 py-2 border-b flex items-center gap-2 shrink-0"
          style={{
            backgroundColor: 'var(--nova-primary-container)',
            borderColor: 'var(--nova-border)',
            color: 'var(--nova-on-primary-container)',
          }}
        >
          <span className="text-xs font-medium whitespace-nowrap">
            {pendingDraft.kind === 'note' ? 'Sticky note' : 'Highlight'} (p.{pendingDraft.page})
          </span>
          <input
            type="text"
            autoFocus
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') savePendingDraft();
              if (e.key === 'Escape') setPendingDraft(null);
            }}
            placeholder={
              pendingDraft.kind === 'note'
                ? 'Type your note for this spot…'
                : 'Add an optional comment (or press Enter to save highlight)…'
            }
            className="flex-1 px-2.5 py-1 rounded-lg border text-xs outline-none"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
              color: 'var(--nova-text)',
            }}
          />
          <button
            type="button"
            onClick={savePendingDraft}
            className="px-3 py-1 rounded-lg text-xs font-medium text-white whitespace-nowrap cursor-pointer"
            style={{ backgroundColor: 'var(--nova-primary)' }}
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setPendingDraft(null)}
            title="Cancel"
            className="p-1 rounded-lg hover:bg-black/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Selected Annotation Inspector */}
      {!pendingDraft && selectedAnnotation && selectedAnnotation.page === activePage && (
        <div
          className="px-3 py-2 border-b flex items-center gap-2 shrink-0"
          style={{
            backgroundColor: 'var(--nova-bg)',
            borderColor: 'var(--nova-border)',
          }}
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{
              backgroundColor:
                (ANNOTATION_COLORS[selectedAnnotation.color] ?? ANNOTATION_COLORS.amber).strokeHex,
            }}
          />
          <span className="text-xs font-medium whitespace-nowrap">
            #{annotationIndexMap.get(selectedAnnotation.id)}
          </span>
          <input
            type="text"
            value={editingNote}
            onChange={(e) => setEditingNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onUpdateAnnotationNote(selectedAnnotation.id, editingNote.trim());
              }
            }}
            placeholder="Add or edit note…"
            className="flex-1 px-2.5 py-1 rounded-lg border text-xs outline-none"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
              color: 'var(--nova-text)',
            }}
          />
          <button
            type="button"
            onClick={() => onUpdateAnnotationNote(selectedAnnotation.id, editingNote.trim())}
            className="px-2.5 py-1 rounded-lg text-xs font-medium text-white whitespace-nowrap cursor-pointer"
            style={{ backgroundColor: 'var(--nova-primary)' }}
          >
            Update
          </button>
          <button
            type="button"
            onClick={() => {
              onDeleteAnnotation(selectedAnnotation.id);
              onSelectAnnotation(null);
            }}
            title="Delete annotation"
            className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer"
            style={{ color: 'var(--nova-muted)' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSelectAnnotation(null)}
            title="Close inspector"
            className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
            style={{ color: 'var(--nova-muted)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hint bar */}
      <div
        className="px-3 py-1 text-[11px] border-b shrink-0 flex items-center justify-between"
        style={{
          backgroundColor: 'var(--nova-bg)',
          borderColor: 'var(--nova-border)',
          color: 'var(--nova-muted)',
        }}
      >
        <span>
          {tool === 'highlight'
            ? 'Drag anywhere on the page to highlight an area.'
            : tool === 'note'
              ? 'Click anywhere on the page to drop a numbered sticky note.'
              : 'Click any highlight or pin to inspect or edit its note.'}
        </span>
        <span className="tabular-nums">
          {pageAnnotations.length} on page {activePage}
        </span>
      </div>

      {/* Scrollable PDF Page Canvas */}
      <div
        className="flex-1 min-h-0 overflow-auto p-4 flex justify-center items-start"
        style={{ backgroundColor: 'var(--nova-bg)' }}
      >
        {loadingPdf ? (
          <div className="py-16 flex items-center gap-2 text-sm" style={{ color: 'var(--nova-muted)' }}>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Rendering PDF locally…</span>
          </div>
        ) : renderError ? (
          <div className="py-16 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
            {renderError}
          </div>
        ) : (
          <div
            className="relative shadow-md border bg-white select-none"
            style={{
              borderColor: 'var(--nova-border)',
              width: canvasDims.width || undefined,
              height: canvasDims.height || undefined,
            }}
          >
            <canvas ref={canvasRef} className="block" />

            {/* Interactive Annotation Overlay */}
            <div
              ref={overlayRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="absolute inset-0 touch-none"
              style={{
                cursor:
                  tool === 'highlight'
                    ? 'crosshair'
                    : tool === 'note'
                      ? 'copy'
                      : 'default',
              }}
            >
              {/* Saved page annotations */}
              {pageAnnotations.map((ann) => {
                const palette = ANNOTATION_COLORS[ann.color] ?? ANNOTATION_COLORS.amber;
                const isSelected = ann.id === selectedAnnotationId;
                const idxNum = annotationIndexMap.get(ann.id);

                if (
                  ann.kind === 'highlight' &&
                  typeof ann.x === 'number' &&
                  typeof ann.y === 'number' &&
                  typeof ann.width === 'number' &&
                  typeof ann.height === 'number'
                ) {
                  return (
                    <button
                      key={ann.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAnnotation(ann.id);
                      }}
                      title={ann.note || `Highlight #${idxNum}`}
                      className="absolute rounded-[2px] transition-shadow cursor-pointer"
                      style={{
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        width: `${ann.width * 100}%`,
                        height: `${ann.height * 100}%`,
                        backgroundColor: palette.fillRgba,
                        border: isSelected
                          ? `2px solid ${palette.strokeHex}`
                          : `1px solid ${palette.strokeHex}`,
                      }}
                    >
                      {ann.note && idxNum && (
                        <span
                          className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full text-[10px] font-bold text-white flex items-center justify-center shadow"
                          style={{ backgroundColor: palette.strokeHex }}
                        >
                          {idxNum}
                        </span>
                      )}
                    </button>
                  );
                }

                if (
                  ann.kind === 'note' &&
                  typeof ann.x === 'number' &&
                  typeof ann.y === 'number'
                ) {
                  return (
                    <button
                      key={ann.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectAnnotation(ann.id);
                      }}
                      title={ann.note || `Sticky note #${idxNum}`}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[11px] font-bold text-white flex items-center justify-center shadow-md cursor-pointer transition-transform hover:scale-110"
                      style={{
                        left: `${ann.x * 100}%`,
                        top: `${ann.y * 100}%`,
                        backgroundColor: palette.strokeHex,
                        boxShadow: isSelected
                          ? '0 0 0 2px #FFFFFF, 0 0 0 4px #111827'
                          : '0 0 0 2px #FFFFFF',
                      }}
                    >
                      {idxNum}
                    </button>
                  );
                }
                return null;
              })}

              {/* Active drag-to-highlight preview */}
              {activeDragRect && (
                <div
                  className="absolute pointer-events-none rounded-[2px]"
                  style={{
                    left: `${activeDragRect.x * 100}%`,
                    top: `${activeDragRect.y * 100}%`,
                    width: `${activeDragRect.width * 100}%`,
                    height: `${activeDragRect.height * 100}%`,
                    backgroundColor: ANNOTATION_COLORS[color].fillRgba,
                    border: `1.5px dashed ${ANNOTATION_COLORS[color].strokeHex}`,
                  }}
                />
              )}

              {/* Pending draft preview while user types note */}
              {pendingDraft && pendingDraft.page === activePage && (
                pendingDraft.kind === 'highlight' &&
                pendingDraft.width &&
                pendingDraft.height ? (
                  <div
                    className="absolute pointer-events-none rounded-[2px]"
                    style={{
                      left: `${pendingDraft.x * 100}%`,
                      top: `${pendingDraft.y * 100}%`,
                      width: `${pendingDraft.width * 100}%`,
                      height: `${pendingDraft.height * 100}%`,
                      backgroundColor: ANNOTATION_COLORS[pendingDraft.color].fillRgba,
                      border: `2px solid ${ANNOTATION_COLORS[pendingDraft.color].strokeHex}`,
                    }}
                  />
                ) : (
                  <div
                    className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[11px] font-bold text-white flex items-center justify-center shadow-md"
                    style={{
                      left: `${pendingDraft.x * 100}%`,
                      top: `${pendingDraft.y * 100}%`,
                      backgroundColor: ANNOTATION_COLORS[pendingDraft.color].strokeHex,
                      boxShadow: '0 0 0 2px #FFFFFF',
                    }}
                  >
                    +
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
