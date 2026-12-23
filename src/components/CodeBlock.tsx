import React, { useMemo, useState } from 'react';
import hljs from 'highlight.js/lib/common';
import { Check, Copy } from 'lucide-react';
import { triggerHaptic } from '../services/haptics';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Safely converts highlight.js escaped HTML (`<span class="hljs-...">`)
 * into React elements without using innerHTML injection.
 */
function hljsHtmlToReact(html: string): React.ReactNode[] {
  const tokenRegex = /(<span class="[a-zA-Z0-9 _-]+">|<\/span>)/g;
  const parts = html.split(tokenRegex);
  const stack: Array<{ className?: string; children: React.ReactNode[] }> = [
    { children: [] },
  ];
  let keyCounter = 0;

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('<span class="')) {
      const className = part.slice(13, -2);
      stack.push({ className, children: [] });
    } else if (part === '</span>') {
      if (stack.length > 1) {
        const finished = stack.pop()!;
        const node = (
          <span key={`hl-${keyCounter++}`} className={finished.className}>
            {finished.children}
          </span>
        );
        stack[stack.length - 1].children.push(node);
      }
    } else {
      stack[stack.length - 1].children.push(decodeHtmlEntities(part));
    }
  }

  while (stack.length > 1) {
    const unclosed = stack.pop()!;
    stack[stack.length - 1].children.push(
      <span key={`hl-${keyCounter++}`} className={unclosed.className}>
        {unclosed.children}
      </span>
    );
  }

  return stack[0].children;
}

interface CodeBlockProps {
  code: string;
  language?: string;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
  const [copied, setCopied] = useState(false);

  const { nodes, detectedLang } = useMemo(() => {
    const cleanLang = (language ?? '').trim().toLowerCase();
    try {
      if (cleanLang && hljs.getLanguage(cleanLang)) {
        const res = hljs.highlight(code, { language: cleanLang, ignoreIllegals: true });
        return { nodes: hljsHtmlToReact(res.value), detectedLang: cleanLang };
      }
      if (code.length < 25000) {
        const res = hljs.highlightAuto(code);
        return {
          nodes: hljsHtmlToReact(res.value),
          detectedLang: cleanLang || res.language || 'text',
        };
      }
    } catch {
      // Fallback to plain text if highlighting fails
    }
    return { nodes: [code], detectedLang: cleanLang || 'text' };
  }, [code, language]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      triggerHaptic(6);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="nova-code-block my-2.5 rounded-xl border overflow-hidden"
      style={{ borderColor: 'var(--nova-border)' }}
    >
      <div
        className="flex items-center justify-between px-3 py-1.5 text-xs border-b select-none"
        style={{
          backgroundColor: 'var(--nova-surface-alt)',
          borderColor: 'var(--nova-border)',
          color: 'var(--nova-muted)',
        }}
      >
        <span className="font-mono font-medium lowercase tracking-tight">
          {detectedLang}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          style={{ color: copied ? 'var(--nova-primary)' : 'var(--nova-text)' }}
          title="Copy code"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="nova-code-pre m-0 p-3 overflow-x-auto text-[13px] leading-relaxed">
        <code className="font-mono">{nodes}</code>
      </pre>
    </div>
  );
};
