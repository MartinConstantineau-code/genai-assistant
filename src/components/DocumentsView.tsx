import React, { useRef, useState } from 'react';
import { ArrowLeft, FileText, FileUp, Menu, Plus, Trash2 } from 'lucide-react';
import type { IndexedDocument } from '../types';

interface DocumentsViewProps {
  documents: IndexedDocument[];
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onImportDocument: (name: string, content: string, sizeBytes?: number) => void;
  onDeleteDocument: (name: string) => void;
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  documents,
  onBack,
  onOpenMobileMenu,
  onImportDocument,
  onDeleteDocument,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [showPaste, setShowPaste] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    let imported = 0;
    for (const file of files) {
      try {
        const text = await file.text();
        if (text.trim()) {
          onImportDocument(file.name, text, file.size);
          imported++;
        }
      } catch {
        setStatus(`Could not read ${file.name}`);
      }
    }
    if (imported > 0) {
      setStatus(`Indexed ${imported} document${imported === 1 ? '' : 's'}`);
    }
    e.target.value = '';
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const title = noteTitle.trim();
    const body = noteContent.trim();
    if (!title || !body) return;
    const filename = title.includes('.') ? title : `${title}.txt`;
    onImportDocument(filename, body);
    setNoteTitle('');
    setNoteContent('');
    setShowPaste(false);
    setStatus(`Indexed "${filename}"`);
  };

  return (
    <div className="flex-1 flex flex-col h-full min-w-0">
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
          className="p-2 rounded-full lg:hidden cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <Menu className="w-5 h-5" />
        </button>
        <button
          type="button"
          onClick={onBack}
          title="Back to chat"
          className="p-2 rounded-full cursor-pointer"
          style={{ color: 'var(--nova-text)' }}
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-lg font-medium">Documents</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-4">
          <p className="text-sm leading-relaxed" style={{ color: 'var(--nova-text)' }}>
            Nova answers questions about these documents and cites them in chat. Indexing and
            retrieval run locally in your browser.
          </p>

          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".txt,.md,.csv,.json,.log,.html,.xml"
            onChange={handleFileChange}
            className="hidden"
          />

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex-1 py-3 px-5 rounded-full font-medium text-sm text-white flex items-center justify-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            >
              <FileUp className="w-4 h-4" />
              <span>Import text or markdown file</span>
            </button>

            <button
              type="button"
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
              {documents.map((doc) => (
                <div key={doc.name} className="py-3 flex items-center gap-3">
                  <FileText className="w-5 h-5 shrink-0" style={{ color: 'var(--nova-muted)' }} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{doc.name}</div>
                    <div className="text-xs" style={{ color: 'var(--nova-muted)' }}>
                      {doc.chunks.length} chunk{doc.chunks.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteDocument(doc.name)}
                    title="Delete document"
                    className="p-2 rounded-full hover:bg-black/5 cursor-pointer"
                    style={{ color: 'var(--nova-muted)' }}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
