import React from 'react';
import { Brain, FileText, HeartPulse, MessageSquare, Settings } from 'lucide-react';
import type { ActiveView } from '../types';

interface MobileBottomNavProps {
  activeView: ActiveView;
  onNavigate: (view: ActiveView) => void;
}

export function triggerHaptic(ms = 8): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // Ignore unsupported environments
    }
  }
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeView,
  onNavigate,
}) => {
  const items: Array<{ id: ActiveView; label: string; icon: React.ReactNode }> = [
    { id: 'chat', label: 'Chat', icon: <MessageSquare className="w-5 h-5" /> },
    { id: 'documents', label: 'Docs', icon: <FileText className="w-5 h-5" /> },
    { id: 'memories', label: 'Memory', icon: <Brain className="w-5 h-5" /> },
    { id: 'wellbeing', label: 'Mood', icon: <HeartPulse className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="lg:hidden border-t shrink-0 grid grid-cols-5 px-1 pt-1.5"
      style={{
        backgroundColor: 'var(--nova-bar)',
        borderColor: 'var(--nova-border)',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
      }}
    >
      {items.map((item) => {
        const active =
          activeView === item.id ||
          (item.id === 'settings' &&
            (activeView === 'achievements' || activeView === 'starred'));
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onNavigate(item.id);
            }}
            className="flex flex-col items-center justify-center gap-0.5 py-1 min-h-[48px] active:scale-95 transition-transform cursor-pointer"
            style={{
              color: active ? 'var(--nova-on-primary-container)' : 'var(--nova-muted)',
            }}
          >
            <span
              className="px-4 py-1 rounded-full transition-colors flex items-center justify-center"
              style={{
                backgroundColor: active ? 'var(--nova-primary-container)' : 'transparent',
              }}
            >
              {item.icon}
            </span>
            <span className="text-[11px] font-medium leading-none">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
