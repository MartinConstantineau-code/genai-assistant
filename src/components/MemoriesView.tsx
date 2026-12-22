import React, { useState } from 'react';
import { ArrowLeft, Brain, Menu, Plus, Trash2, X } from 'lucide-react';

interface MemoriesViewProps {
  assistantName: string;
  memories: string[];
  onBack: () => void;
  onOpenMobileMenu: () => void;
  onAddMemory: (fact: string) => void;
  onRemoveMemory: (index: number) => void;
  onClearAll: () => void;
}

export const MemoriesView: React.FC<MemoriesViewProps> = ({
  assistantName,
  memories,
  onBack,
  onOpenMobileMenu,
  onAddMemory,
  onRemoveMemory,
  onClearAll,
}) => {
  const [draft, setDraft] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddMemory(trimmed);
    setDraft('');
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
        <h1 className="text-lg font-medium flex-1">{assistantName}&apos;s memory</h1>
        {memories.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            title="Forget everything"
            className="px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 hover:bg-black/5 cursor-pointer"
            style={{ color: 'var(--nova-muted)' }}
          >
            <Trash2 className="w-4 h-4" />
            <span>Forget all</span>
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-2xl mx-auto space-y-5">
          <p className="text-sm" style={{ color: 'var(--nova-muted)' }}>
            Facts {assistantName} remembers across conversations ({memories.length}/50). Tell{' '}
            {assistantName} &ldquo;remember that…&rdquo; in chat, or add a fact below.
          </p>

          <form onSubmit={handleAdd} className="flex gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="e.g. Prefers metric units"
              className="flex-1 px-4 py-2.5 rounded-xl border text-sm outline-none"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
                color: 'var(--nova-text)',
              }}
            />
            <button
              type="submit"
              disabled={!draft.trim() || memories.length >= 50}
              className="px-5 py-2.5 rounded-full text-sm font-medium text-white flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            >
              <Plus className="w-4 h-4" />
              <span>Save</span>
            </button>
          </form>

          {memories.length === 0 ? (
            <div className="py-12 text-center text-sm" style={{ color: 'var(--nova-muted)' }}>
              Nothing remembered yet.
            </div>
          ) : (
            <div
              className="rounded-2xl border divide-y overflow-hidden"
              style={{
                backgroundColor: 'var(--nova-surface)',
                borderColor: 'var(--nova-border)',
              }}
            >
              {memories.map((fact, idx) => (
                <div key={`${fact}-${idx}`} className="px-4 py-3 flex items-center gap-3">
                  <Brain className="w-4 h-4 shrink-0" style={{ color: 'var(--nova-primary)' }} />
                  <span className="flex-1 text-sm">{fact}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveMemory(idx)}
                    title="Forget this"
                    className="p-1.5 rounded-full hover:bg-black/5 cursor-pointer"
                    style={{ color: 'var(--nova-muted)' }}
                  >
                    <X className="w-4 h-4" />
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
