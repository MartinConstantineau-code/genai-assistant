import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  FileUp,
  Highlighter,
  Layers,
  Loader2,
  Menu,
  MessageSquare,
  PanelRight,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { AnnotationColor, DocumentAnnotation, IndexedDocument } from '../types';
import { extractDocumentFile } from '../services/agent';
import { extractDocumentLocally } from '../services/localExtract';
import { loadPdfBlob, savePdfBlob } from '../services/idb';
import { ANNOTATION_COLORS, exportAnnotatedDocumentAsPdf } from '../services/pdfExport';
import { PdfAnnotationViewer } from './PdfAnnotationViewer';

interface DocumentsViewProps {
  documents: IndexedDocument[];
  initialSelectedDocName?: string | null;
  onClearInitialSelectedDoc?: () => void;
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onImportDocument: (
    name: string,
    content: string,
    sizeBytes?: number,
    options?: { hasPdfBlob?: boolean }
  ) => Promise<void> | void;
  onDeleteDocument: (name: string) => void;
  onUpdateAnnotations: (docName: string, annotations: DocumentAnnotation[]) => void;
  onAskAboutDocument?: (docName: string, promptOverride?: string) => void;
}

const BINARY_EXTS = new Set(['pdf', 'docx', 'epub']);
const COLOR_ORDER: AnnotationColor[] = ['amber', 'teal', 'rose', 'sky'];

function makeAnnId(): string {
  return `ann_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderHighlighted(
  text: string,
  query: string,
  textAnnotations: DocumentAnnotation[] = []
): React.ReactNode {
  type SpanRange = {
    start: number;
    end: number;
    bg: string;
    color: string;
    title?: string;
  };

  const ranges: SpanRange[] = [];
  const lower = text.toLowerCase();

  // Collect saved text-highlight passages
  for (const ann of textAnnotations) {
    const quote = ann.quote?.trim();
    if (!quote || quote.length < 2) continue;
    const idx = lower.indexOf(quote.toLowerCase());
    if (idx >= 0) {
      const palette = ANNOTATION_COLORS[ann.color] ?? ANNOTATION_COLORS.amber;
      ranges.push({
        start: idx,
        end: idx + quote.length,
        bg: palette.fillRgba,
        color: 'inherit',
        title: ann.note || 'Highlighted excerpt',
      });
    }
  }

  // Collect active search matches (highest priority)
  const q = query.trim();
  if (q) {
    const qLower = q.toLowerCase();
    let cursor = 0;
    let matchIdx = lower.indexOf(qLower, cursor);
    while (matchIdx >= 0) {
      ranges.push({
        start: matchIdx,
        end: matchIdx + q.length,
        bg: 'var(--nova-primary-container)',
        color: 'var(--nova-on-primary-container)',
      });
      cursor = matchIdx + q.length;
      matchIdx = lower.indexOf(qLower, cursor);
    }
  }

  if (ranges.length === 0) return text;

  ranges.sort((a, b) => a.start - b.start || b.end - a.end);

  const parts: React.ReactNode[] = [];
  let pos = 0;
  let key = 0;
  for (const r of ranges) {
    if (r.start < pos) continue; // skip overlapping sub-range
    if (r.start > pos) {
      parts.push(text.slice(pos, r.start));
    }
    parts.push(
      <mark
        key={`hl-${key++}`}
        title={r.title}
        className="rounded px-0.5"
        style={{ backgroundColor: r.bg, color: r.color }}
      >
        {text.slice(r.start, r.end)}
      </mark>
    );
    pos = r.end;
  }
  if (pos < text.length) {
    parts.push(text.slice(pos));
  }
  return parts;
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  documents,
  initialSelectedDocName,
  onClearInitialSelectedDoc,
  onOpenMobileMenu,
  onImportDocument,
  onDeleteDocument,
  onUpdateAnnotations,
  onAskAboutDocument,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const fullTextRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  // Built-in Document Reader & PDF Annotation state
  const [selectedDocName, setSelectedDocName] = useState<string | null>(
    initialSelectedDocName ?? null
  );
  const [readerMode, setReaderMode] = useState<'pdf' | 'full' | 'chunks'>('full');
  const [readerSearch, setReaderSearch] = useState('');
  const [copiedDoc, setCopiedDoc] = useState(false);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [loadingBlob, setLoadingBlob] = useState(false);
  const [activePdfPage, setActivePdfPage] = useState(1);
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [showNotesPanel, setShowNotesPanel] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);

  // Text-selection highlight composer (for Full text mode)
  const [selectedExcerpt, setSelectedExcerpt] = useState('');
  const [textNoteDraft, setTextNoteDraft] = useState('');
  const [textAnnColor, setTextAnnColor] = useState<AnnotationColor>('amber');

  // Inline note editing inside the Annotations sidebar
  const [editingSidebarAnnId, setEditingSidebarAnnId] = useState<string | null>(null);
  const [editingSidebarText, setEditingSidebarText] = useState('');

  useEffect(() => {
    if (initialSelectedDocName) {
      setSelectedDocName(initialSelectedDocName);
      setReaderSearch('');
      onClearInitialSelectedDoc?.();
    }
  }, [initialSelectedDocName, onClearInitialSelectedDoc]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.name === selectedDocName) ?? null,
    [documents, selectedDocName]
  );

  // Load cached local PDF binary whenever a document is opened in the reader
  useEffect(() => {
    let cancelled = false;
    setSelectedAnnId(null);
    setSelectedExcerpt('');
    setTextNoteDraft('');
    setActivePdfPage(1);

    if (!activeDoc) {
      setPdfBytes(null);
      return;
    }

    const isPdf = activeDoc.name.toLowerCase().endsWith('.pdf') || Boolean(activeDoc.hasPdfBlob);
    if (!isPdf) {
      setPdfBytes(null);
      setReaderMode((prev) => (prev === 'pdf' ? 'full' : prev));
      return;
    }

    setLoadingBlob(true);
    void loadPdfBlob(activeDoc.name)
      .then((bytes) => {
        if (cancelled) return;
        setPdfBytes(bytes);
        setReaderMode(bytes ? 'pdf' : 'full');
      })
      .finally(() => {
        if (!cancelled) setLoadingBlob(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeDoc?.name, activeDoc?.hasPdfBlob]);

  const activeAnnotations = useMemo(
    () => activeDoc?.annotations ?? [],
    [activeDoc?.annotations]
  );

  const textOnlyAnnotations = useMemo(
    () => activeAnnotations.filter((a) => a.kind === 'text' && a.quote),
    [activeAnnotations]
  );

  const fullText = useMemo(() => {
    if (!activeDoc) return '';
    return activeDoc.chunks.map((c) => c.content).join('\n\n');
  }, [activeDoc]);

  const filteredChunks = useMemo(() => {
    if (!activeDoc) return [];
    const q = readerSearch.trim().toLowerCase();
    if (!q) return activeDoc.chunks;
    return activeDoc.chunks.filter((c) => c.content.toLowerCase().includes(q));
  }, [activeDoc, readerSearch]);

  const matchCount = useMemo(() => {
    const q = readerSearch.trim().toLowerCase();
    if (!q || !fullText) return 0;
    let count = 0;
    let idx = fullText.toLowerCase().indexOf(q);
    while (idx >= 0) {
      count++;
      idx = fullText.toLowerCase().indexOf(q, idx + q.length);
    }
    return count;
  }, [fullText, readerSearch]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setBusy(true);
    let imported = 0;
    try {
      for (const file of files) {
        try {
          const ext = file.name.toLowerCase().split('.').pop() ?? '';
          let text = '';
          let hasPdfBlob = false;

          if (ext === 'pdf') {
            setStatus(`Saving & extracting ${file.name} locally…`);
            const rawBytes = new Uint8Array(await file.arrayBuffer());
            await savePdfBlob(file.name, rawBytes);
            hasPdfBlob = true;
            try {
              const localRes = await extractDocumentLocally(file);
              text = localRes.text;
            } catch {
              if (navigator.onLine) {
                const b64 = await fileToBase64(file);
                const extracted = await extractDocumentFile(file.name, b64);
                text = extracted.text;
              }
            }
          } else if (BINARY_EXTS.has(ext)) {
            setStatus(`Extracting ${file.name} locally…`);
            try {
              const localRes = await extractDocumentLocally(file);
              text = localRes.text;
            } catch {
              if (navigator.onLine) {
                const b64 = await fileToBase64(file);
                const extracted = await extractDocumentFile(file.name, b64);
                text = extracted.text;
              } else {
                throw new Error(`Could not extract ${file.name} offline`);
              }
            }
          } else {
            const localRes = await extractDocumentLocally(file);
            text = localRes.text;
          }

          if (text.trim() || hasPdfBlob) {
            setStatus(`Indexing ${file.name} (semantic + keyword)…`);
            await onImportDocument(
              file.name,
              text.trim() || `[Scanned PDF: ${file.name}]`,
              file.size,
              { hasPdfBlob }
            );
            imported++;
          }
        } catch (err) {
          setStatus(
            err instanceof Error ? `${file.name}: ${err.message}` : `Could not read ${file.name}`
          );
        }
      }
      if (imported > 0) {
        setStatus(`Indexed ${imported} document${imported === 1 ? '' : 's'}`);
      }
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = noteTitle.trim();
    const body = noteContent.trim();
    if (!title || !body) return;
    const filename = title.includes('.') ? title : `${title}.txt`;
    setBusy(true);
    setStatus(`Indexing "${filename}"…`);
    try {
      await onImportDocument(filename, body);
      setNoteTitle('');
      setNoteContent('');
      setShowPaste(false);
      setStatus(`Indexed "${filename}"`);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyDoc = async () => {
    if (!fullText) return;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopiedDoc(true);
      window.setTimeout(() => setCopiedDoc(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleAddAnnotation = (ann: Omit<DocumentAnnotation, 'id' | 'createdAt'>) => {
    if (!activeDoc) return;
    const created: DocumentAnnotation = {
      ...ann,
      id: makeAnnId(),
      createdAt: Date.now(),
    };
    const next = [...activeAnnotations, created];
    onUpdateAnnotations(activeDoc.name, next);
    setSelectedAnnId(created.id);
  };

  const handleUpdateAnnotationNote = (id: string, note: string) => {
    if (!activeDoc) return;
    const next = activeAnnotations.map((a) => (a.id === id ? { ...a, note } : a));
    onUpdateAnnotations(activeDoc.name, next);
  };

  const handleDeleteAnnotation = (id: string) => {
    if (!activeDoc) return;
    const next = activeAnnotations.filter((a) => a.id !== id);
    onUpdateAnnotations(activeDoc.name, next);
    if (selectedAnnId === id) setSelectedAnnId(null);
  };

  const handleTextSelectionCapture = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const picked = sel.toString().trim();
    if (picked.length >= 2 && picked.length <= 600) {
      setSelectedExcerpt(picked);
    }
  };

  const handleSaveTextHighlight = () => {
    if (!selectedExcerpt.trim() && !textNoteDraft.trim()) return;
    handleAddAnnotation({
      kind: 'text',
      color: textAnnColor,
      quote: selectedExcerpt.trim() || undefined,
      note: textNoteDraft.trim(),
    });
    setSelectedExcerpt('');
    setTextNoteDraft('');
    window.getSelection()?.removeAllRanges();
  };

  const handleExportAnnotatedPdf = async () => {
    if (!activeDoc || exportingPdf) return;
    setExportingPdf(true);
    try {
      await exportAnnotatedDocumentAsPdf(activeDoc, pdfBytes);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleAskAboutNotes = () => {
    if (!activeDoc || !onAskAboutDocument) return;
    const summary = activeAnnotations
      .slice(0, 12)
      .map((a, idx) => {
        const loc = a.page ? `Page ${a.page}` : 'Excerpt';
        const q = a.quote ? `"${a.quote}"` : '';
        const n = a.note ? `Note: ${a.note}` : '';
        return `${idx + 1}. [${loc}] ${[q, n].filter(Boolean).join(' — ')}`;
      })
      .join('\n');
    const prompt = summary
      ? `Review my annotations on "${activeDoc.name}" and synthesize the key insights or open questions:\n\n${summary}`
      : `Summarize the key points from my imported document "${activeDoc.name}".`;
    const name = activeDoc.name;
    setSelectedDocName(null);
    onAskAboutDocument(name, prompt);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 relative">
      <header
        className="h-14 px-3 sm:px-4 flex items-center gap-2 border-b shrink-0"
        style={{
          backgroundColor: 'var(--nova-bar)',
          borderColor: 'var(--nova-border)',
        }}
      >
        <button
          type="button"
          onClick={onOpenMobileMenu}
          title="Open menu"
          className="p-2 rounded-full lg:hidden cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-medium">Documents</h1>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-4">
          <p className="text-sm leading-relaxed" style={{ color: 'var(--nova-text)' }}>
            Import PDFs, Word (.docx), EPUB books, Markdown, or text notes. Nova stores them
            locally with hybrid semantic + keyword indexing, lets you highlight and annotate PDF
            pages, and cites excerpts in chat.
          </p>

          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".pdf,.docx,.epub,.txt,.md,.csv,.json,.log,.html,.xml,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/epub+zip"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="flex-1 py-3 px-5 rounded-full font-medium text-sm text-white flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileUp className="w-4 h-4" />
              )}
              <span>{busy ? 'Processing…' : 'Import PDF, DOCX, EPUB, or text'}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setShowPaste((v) => !v)}
              className="py-3 px-5 rounded-full font-medium text-sm border flex items-center justify-center gap-2 cursor-pointer"
              style={{
                borderColor: 'var(--nova-border)',
                backgroundColor: 'var(--nova-surface)',
                color: 'var(--nova-text)',
              }}
            >
              <Plus className="w-4 h-4" />
              <span>Paste text note</span>
            </button>
          </div>

          {status && (
            <p className="text-xs font-medium" style={{ color: 'var(--nova-primary)' }}>
              {status}
            </p>
          )}

          {showPaste && (
            <form
              onSubmit={handleAddNote}
              className="p-4 rounded-2xl border space-y-3"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Document title (e.g. project-notes.md)"
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
              <textarea
                rows={5}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Paste document text here..."
                className="w-full px-3 py-2 rounded-xl border text-sm outline-none resize-y"
                style={{
                  backgroundColor: 'var(--nova-bg)',
                  borderColor: 'var(--nova-border)',
                  color: 'var(--nova-text)',
                }}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPaste(false)}
                  className="px-4 py-1.5 rounded-full text-sm cursor-pointer"
                  style={{ color: 'var(--nova-muted)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-full text-sm font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--nova-primary)' }}
                >
                  Index document
                </button>
              </div>
            </form>
          )}

          <hr style={{ borderColor: 'var(--nova-border)' }} />

          {documents.length === 0 ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
              No documents yet
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--nova-border)' }}>
              {documents.map((doc) => {
                const isSemantic = doc.chunks.some(
                  (c) => Array.isArray(c.embedding) && c.embedding.length > 0
                );
                const annCount = doc.annotations?.length ?? 0;
                return (
                  <div
                    key={doc.name}
                    onClick={() => {
                      setSelectedDocName(doc.name);
                      setReaderSearch('');
                    }}
                    className="nova-nav-item py-3 px-2 -mx-2 rounded-xl flex items-center gap-3 cursor-pointer"
                  >
                    <FileText
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--nova-primary)' }}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{doc.name}</div>
                      <div className="text-xs tabular-nums flex flex-wrap items-center gap-x-1.5" style={{ color: 'var(--nova-muted)' }}>
                        <span>
                          {doc.chunks.length} chunk{doc.chunks.length === 1 ? '' : 's'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(doc.sizeBytes)}</span>
                        {isSemantic && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Semantic</span>
                          </>
                        )}
                        {annCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span style={{ color: 'var(--nova-primary)' }}>
                              {annCount} annotation{annCount === 1 ? '' : 's'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDocName(doc.name);
                        setReaderSearch('');
                      }}
                      title="Open reader & annotations"
                      className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                      style={{ color: 'var(--nova-primary)' }}
                    >
                      <BookOpen className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (selectedDocName === doc.name) setSelectedDocName(null);
                        onDeleteDocument(doc.name);
                      }}
                      title="Delete document"
                      className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                      style={{ color: 'var(--nova-muted)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Built-in Document Reader & PDF Annotation Workspace */}
      {activeDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-black/50 backdrop-blur-[1px]"
          onClick={() => setSelectedDocName(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Document reader: ${activeDoc.name}`}
        >
          <div
            className="w-full max-w-5xl h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
              color: 'var(--nova-text)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Reader Header */}
            <div
              className="px-4 py-3 border-b flex items-center gap-3 shrink-0"
              style={{
                backgroundColor: 'var(--nova-bar)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <BookOpen className="w-5 h-5 shrink-0" style={{ color: 'var(--nova-primary)' }} />
              <div className="flex-1 min-w-0">
                <h2 className="text-sm sm:text-base font-semibold truncate">{activeDoc.name}</h2>
                <div
                  className="text-xs tabular-nums flex flex-wrap items-center gap-x-1.5"
                  style={{ color: 'var(--nova-muted)' }}
                >
                  <span>
                    {activeDoc.chunks.length} chunk{activeDoc.chunks.length === 1 ? '' : 's'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(activeDoc.sizeBytes)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeAnnotations.length} annotation{activeAnnotations.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleExportAnnotatedPdf()}
                title="Export annotated PDF"
                className="px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 hover:bg-black/5 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  borderColor: 'var(--nova-border)',
                  backgroundColor: 'var(--nova-surface)',
                  color: 'var(--nova-text)',
                }}
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {exportingPdf ? 'Exporting…' : 'Export PDF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowNotesPanel((v) => !v)}
                title={showNotesPanel ? 'Hide annotations panel' : 'Show annotations panel'}
                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                style={{
                  color: showNotesPanel ? 'var(--nova-primary)' : 'var(--nova-text)',
                }}
              >
                <PanelRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => void handleCopyDoc()}
                title="Copy full text"
                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                style={{ color: copiedDoc ? 'var(--nova-primary)' : 'var(--nova-text)' }}
              >
                {copiedDoc ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => setSelectedDocName(null)}
                title="Close reader"
                className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                style={{ color: 'var(--nova-text)' }}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Reader Toolbar: View Switch + In-Doc Search + Ask Nova */}
            <div
              className="px-4 py-2 border-b flex flex-wrap items-center gap-2 shrink-0"
              style={{
                backgroundColor: 'var(--nova-bg)',
                borderColor: 'var(--nova-border)',
              }}
            >
              <div
                className="inline-flex p-0.5 rounded-xl border text-xs font-medium"
                style={{
                  backgroundColor: 'var(--nova-surface)',
                  borderColor: 'var(--nova-border)',
                }}
              >
                {pdfBytes && (
                  <button
                    type="button"
                    onClick={() => setReaderMode('pdf')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg whitespace-nowrap cursor-pointer"
                    style={{
                      backgroundColor:
                        readerMode === 'pdf' ? 'var(--nova-primary-container)' : 'transparent',
                      color:
                        readerMode === 'pdf'
                          ? 'var(--nova-on-primary-container)'
                          : 'var(--nova-muted)',
                    }}
                  >
                    <Highlighter className="w-3.5 h-3.5" />
                    <span>PDF Pages</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setReaderMode('full')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg whitespace-nowrap cursor-pointer"
                  style={{
                    backgroundColor:
                      readerMode === 'full' ? 'var(--nova-primary-container)' : 'transparent',
                    color:
                      readerMode === 'full'
                        ? 'var(--nova-on-primary-container)'
                        : 'var(--nova-muted)',
                  }}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Full text</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReaderMode('chunks')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg whitespace-nowrap cursor-pointer"
                  style={{
                    backgroundColor:
                      readerMode === 'chunks' ? 'var(--nova-primary-container)' : 'transparent',
                    color:
                      readerMode === 'chunks'
                        ? 'var(--nova-on-primary-container)'
                        : 'var(--nova-muted)',
                  }}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Chunks ({activeDoc.chunks.length})</span>
                </button>
              </div>

              {readerMode !== 'pdf' && (
                <div
                  className="flex-1 min-w-[160px] h-8 px-2.5 rounded-xl border flex items-center gap-2 text-xs"
                  style={{
                    backgroundColor: 'var(--nova-surface)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--nova-muted)' }} />
                  <input
                    type="text"
                    value={readerSearch}
                    onChange={(e) => setReaderSearch(e.target.value)}
                    placeholder="Find in document…"
                    className="flex-1 bg-transparent outline-none text-xs"
                    style={{ color: 'var(--nova-text)' }}
                  />
                  {readerSearch.trim() && (
                    <span className="tabular-nums text-[11px]" style={{ color: 'var(--nova-primary)' }}>
                      {matchCount} match{matchCount === 1 ? '' : 'es'}
                    </span>
                  )}
                </div>
              )}

              {readerMode === 'pdf' && <div className="flex-1" />}

              {onAskAboutDocument && (
                <button
                  type="button"
                  onClick={() => {
                    const name = activeDoc.name;
                    setSelectedDocName(null);
                    onAskAboutDocument(name);
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--nova-primary)' }}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Ask Nova</span>
                </button>
              )}
            </div>

            {/* Main Split Body: Document Viewport + Annotations Panel */}
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Primary Document Viewport */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                {loadingBlob ? (
                  <div
                    className="flex-1 flex items-center justify-center gap-2 text-sm"
                    style={{ color: 'var(--nova-muted)' }}
                  >
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading PDF…</span>
                  </div>
                ) : readerMode === 'pdf' && pdfBytes ? (
                  <PdfAnnotationViewer
                    pdfBytes={pdfBytes}
                    annotations={activeAnnotations}
                    activePage={activePdfPage}
                    onPageChange={setActivePdfPage}
                    selectedAnnotationId={selectedAnnId}
                    onSelectAnnotation={setSelectedAnnId}
                    onAddAnnotation={handleAddAnnotation}
                    onUpdateAnnotationNote={handleUpdateAnnotationNote}
                    onDeleteAnnotation={handleDeleteAnnotation}
                  />
                ) : readerMode === 'full' ? (
                  <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {/* Text-selection Highlight Composer */}
                    <div
                      className="px-4 py-2 border-b flex flex-wrap items-center gap-2 text-xs shrink-0"
                      style={{
                        backgroundColor: 'var(--nova-bg)',
                        borderColor: 'var(--nova-border)',
                      }}
                    >
                      {selectedExcerpt ? (
                        <>
                          <span
                            className="font-medium truncate max-w-[200px]"
                            style={{ color: 'var(--nova-primary)' }}
                            title={selectedExcerpt}
                          >
                            &ldquo;{selectedExcerpt}&rdquo;
                          </span>
                          <div className="inline-flex items-center gap-1">
                            {COLOR_ORDER.map((c) => {
                              const info = ANNOTATION_COLORS[c];
                              return (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() => setTextAnnColor(c)}
                                  aria-label={`${info.label} highlight`}
                                  className="w-4 h-4 rounded-full cursor-pointer flex items-center justify-center"
                                  style={{
                                    backgroundColor: info.strokeHex,
                                    boxShadow:
                                      textAnnColor === c
                                        ? '0 0 0 1.5px var(--nova-surface), 0 0 0 3px var(--nova-text)'
                                        : 'none',
                                  }}
                                />
                              );
                            })}
                          </div>
                          <input
                            type="text"
                            value={textNoteDraft}
                            onChange={(e) => setTextNoteDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveTextHighlight();
                              if (e.key === 'Escape') setSelectedExcerpt('');
                            }}
                            placeholder="Optional note…"
                            className="flex-1 min-w-[140px] px-2.5 py-1 rounded-lg border outline-none text-xs"
                            style={{
                              backgroundColor: 'var(--nova-surface)',
                              borderColor: 'var(--nova-border)',
                              color: 'var(--nova-text)',
                            }}
                          />
                          <button
                            type="button"
                            onClick={handleSaveTextHighlight}
                            className="px-3 py-1 rounded-lg text-xs font-medium text-white whitespace-nowrap cursor-pointer"
                            style={{ backgroundColor: 'var(--nova-primary)' }}
                          >
                            Save highlight
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedExcerpt('')}
                            className="p-1 rounded hover:bg-black/5 cursor-pointer"
                            style={{ color: 'var(--nova-muted)' }}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <span style={{ color: 'var(--nova-muted)' }}>
                          Select any passage below to highlight &amp; attach a note.
                          {activeDoc.name.toLowerCase().endsWith('.pdf') && !pdfBytes
                            ? ' Re-import this PDF to unlock visual page-by-page canvas annotation.'
                            : ''}
                        </span>
                      )}
                    </div>

                    <div
                      ref={fullTextRef}
                      onMouseUp={handleTextSelectionCapture}
                      onTouchEnd={handleTextSelectionCapture}
                      className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 whitespace-pre-wrap text-sm leading-relaxed break-words"
                    >
                      {renderHighlighted(fullText, readerSearch, textOnlyAnnotations)}
                    </div>
                  </div>
                ) : filteredChunks.length === 0 ? (
                  <div className="py-12 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
                    No chunks match &ldquo;{readerSearch}&rdquo;
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-3">
                    {filteredChunks.map((chunk) => {
                      const hasEmb = Array.isArray(chunk.embedding) && chunk.embedding.length > 0;
                      return (
                        <div
                          key={chunk.id}
                          className="p-3.5 rounded-xl border space-y-1.5"
                          style={{
                            backgroundColor: 'var(--nova-bg)',
                            borderColor: 'var(--nova-border)',
                          }}
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold" style={{ color: 'var(--nova-primary)' }}>
                              Chunk #{chunk.chunkIndex + 1}
                            </span>
                            <span className="tabular-nums" style={{ color: 'var(--nova-muted)' }}>
                              {chunk.content.length} chars ·{' '}
                              {hasEmb ? `${chunk.embedding!.length}-dim vector` : 'keyword only'}
                            </span>
                          </div>
                          <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                            {renderHighlighted(chunk.content, readerSearch, textOnlyAnnotations)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Annotations Side Drawer */}
              {showNotesPanel && (
                <aside
                  className="w-full md:w-72 lg:w-80 h-56 md:h-auto border-t md:border-t-0 md:border-l flex flex-col shrink-0 overflow-hidden"
                  style={{
                    backgroundColor: 'var(--nova-surface)',
                    borderColor: 'var(--nova-border)',
                  }}
                >
                  <div
                    className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
                    style={{ borderColor: 'var(--nova-border)' }}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                      <StickyNote className="w-3.5 h-3.5" style={{ color: 'var(--nova-primary)' }} />
                      <span>Annotations</span>
                      <span className="tabular-nums font-normal" style={{ color: 'var(--nova-muted)' }}>
                        ({activeAnnotations.length})
                      </span>
                    </div>
                    {activeAnnotations.length > 0 && onAskAboutDocument && (
                      <button
                        type="button"
                        onClick={handleAskAboutNotes}
                        className="text-[11px] font-medium hover:underline whitespace-nowrap cursor-pointer"
                        style={{ color: 'var(--nova-primary)' }}
                      >
                        Ask Nova about notes
                      </button>
                    )}
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto divide-y" style={{ borderColor: 'var(--nova-border)' }}>
                    {activeAnnotations.length === 0 ? (
                      <div className="p-5 text-center space-y-1.5">
                        <p className="text-xs font-medium" style={{ color: 'var(--nova-text)' }}>
                          No annotations yet
                        </p>
                        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                          {pdfBytes
                            ? 'Drag on any PDF page to highlight an area, or switch to Note to drop a sticky pin.'
                            : 'Highlight any text in Full text view to save excerpts and notes locally.'}
                        </p>
                      </div>
                    ) : (
                      activeAnnotations.map((ann, idx) => {
                        const palette = ANNOTATION_COLORS[ann.color] ?? ANNOTATION_COLORS.amber;
                        const isSelected = ann.id === selectedAnnId;
                        const isEditing = editingSidebarAnnId === ann.id;
                        return (
                          <div
                            key={ann.id}
                            onClick={() => {
                              setSelectedAnnId(ann.id);
                              if (ann.page && pdfBytes) {
                                setReaderMode('pdf');
                                setActivePdfPage(ann.page);
                              }
                            }}
                            className="p-3 space-y-1.5 cursor-pointer transition-colors"
                            style={{
                              backgroundColor: isSelected ? 'var(--nova-bg)' : 'transparent',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: palette.strokeHex }}
                                />
                                <span className="font-semibold tabular-nums">#{idx + 1}</span>
                                <span style={{ color: 'var(--nova-muted)' }}>·</span>
                                <span className="truncate" style={{ color: 'var(--nova-muted)' }}>
                                  {ann.page ? `Page ${ann.page}` : 'Text highlight'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingSidebarAnnId(ann.id);
                                    setEditingSidebarText(ann.note);
                                  }}
                                  className="text-[11px] hover:underline px-1 cursor-pointer"
                                  style={{ color: 'var(--nova-primary)' }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteAnnotation(ann.id);
                                  }}
                                  title="Delete annotation"
                                  className="p-1 rounded hover:bg-black/5 cursor-pointer"
                                  style={{ color: 'var(--nova-muted)' }}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {ann.quote && (
                              <p
                                className="text-xs italic line-clamp-3 rounded px-2 py-1"
                                style={{
                                  backgroundColor: palette.fillRgba,
                                  color: 'var(--nova-text)',
                                }}
                              >
                                &ldquo;{ann.quote}&rdquo;
                              </p>
                            )}

                            {isEditing ? (
                              <div
                                className="flex items-center gap-1.5 pt-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingSidebarText}
                                  onChange={(e) => setEditingSidebarText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleUpdateAnnotationNote(ann.id, editingSidebarText.trim());
                                      setEditingSidebarAnnId(null);
                                    }
                                    if (e.key === 'Escape') setEditingSidebarAnnId(null);
                                  }}
                                  className="flex-1 px-2 py-1 rounded border text-xs outline-none"
                                  style={{
                                    backgroundColor: 'var(--nova-bg)',
                                    borderColor: 'var(--nova-border)',
                                    color: 'var(--nova-text)',
                                  }}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleUpdateAnnotationNote(ann.id, editingSidebarText.trim());
                                    setEditingSidebarAnnId(null);
                                  }}
                                  className="px-2 py-1 rounded text-xs font-medium text-white cursor-pointer"
                                  style={{ backgroundColor: 'var(--nova-primary)' }}
                                >
                                  Save
                                </button>
                              </div>
                            ) : ann.note ? (
                              <p className="text-xs leading-relaxed break-words">{ann.note}</p>
                            ) : (
                              <p className="text-[11px] italic" style={{ color: 'var(--nova-muted)' }}>
                                Highlight only — click Edit to add a note
                              </p>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </aside>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
