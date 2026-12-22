import React from 'react';
import { FileText, Mic, ShieldCheck, Sparkles } from 'lucide-react';

interface OnboardingScreenProps {
  onDone: () => void;
}

export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({ onDone }) => {
  return (
    <div
      className="min-h-screen flex items-center justify-center p-6"
      style={{ backgroundColor: 'var(--nova-bg)', color: 'var(--nova-text)' }}
    >
      <div className="w-full max-w-md flex flex-col items-center">
        <div
          className="w-16 h-16 rounded-2xl flex items-center justify-center mb-5"
          style={{
            backgroundColor: 'var(--nova-primary-container)',
            color: 'var(--nova-primary)',
          }}
        >
          <Sparkles className="w-9 h-9" />
        </div>

        <h1 className="text-3xl font-semibold tracking-tight mb-8 text-center">
          Welcome to Nova
        </h1>

        <div className="w-full space-y-6 mb-10">
          <div className="flex items-start gap-4">
            <div className="mt-1 shrink-0" style={{ color: 'var(--nova-muted)' }}>
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-medium mb-0.5">Personal &amp; persistent</h2>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                Conversations, memories, documents, and wellbeing logs stay stored locally in your
                browser with full export and control.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <div className="mt-1 shrink-0" style={{ color: 'var(--nova-muted)' }}>
              <Mic className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-medium mb-0.5">Voice conversations</h2>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                Talk to Nova using your microphone and hear answers spoken back aloud.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <div className="mt-1 shrink-0" style={{ color: 'var(--nova-muted)' }}>
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-medium mb-0.5">Your documents</h2>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--nova-muted)' }}>
                Import text, markdown, CSV, or notes, then ask Nova questions with inline source
                citations.
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onDone}
          className="w-full py-3.5 px-6 rounded-full font-medium text-base text-white transition-colors cursor-pointer"
          style={{ backgroundColor: 'var(--nova-primary)' }}
        >
          Get started
        </button>
      </div>
    </div>
  );
};
