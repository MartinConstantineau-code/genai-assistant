import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'compact' | 'settings';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'sidebar' }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'settings') {
      return (
        <div
          className="text-xs font-medium px-3 py-2 rounded-xl"
          style={{
            backgroundColor: 'var(--nova-primary-container)',
            color: 'var(--nova-on-primary-container)',
          }}
        >
          Nova is installed and running in standalone app mode.
        </div>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const label = isInstallable
    ? isAndroid
      ? 'Install on Android'
      : 'Install Nova App'
    : isIOS
      ? 'Install on iOS'
      : 'Install on Android / Device';

  const trigger =
    variant === 'compact' ? (
      isInstallable || isIOS ? (
        <button
          type="button"
          onClick={handleClick}
          title={label}
          className="p-2 rounded-full transition-colors cursor-pointer"
          style={{ color: 'var(--nova-primary)' }}
        >
          <Download className="w-5 h-5" />
        </button>
      ) : null
    ) : variant === 'settings' ? (
      <button
        type="button"
        onClick={handleClick}
        className="px-4 py-2.5 rounded-full text-sm font-medium text-white inline-flex items-center gap-2 transition-opacity hover:opacity-90 cursor-pointer"
        style={{ backgroundColor: 'var(--nova-primary)' }}
      >
        <Smartphone className="w-4 h-4" />
        <span>{label}</span>
      </button>
    ) : (
      <button
        type="button"
        onClick={handleClick}
        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm font-medium transition-opacity hover:opacity-90 cursor-pointer"
        style={{
          backgroundColor: 'var(--nova-primary)',
          color: '#ffffff',
        }}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
    );

  if (!trigger) return null;

  return (
    <>
      {trigger}
      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="w-full max-w-sm rounded-2xl p-6 shadow-xl border space-y-4"
            style={{
              backgroundColor: 'var(--nova-surface)',
              borderColor: 'var(--nova-border)',
              color: 'var(--nova-text)',
            }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold flex items-center gap-2">
                <Smartphone className="w-5 h-5" style={{ color: 'var(--nova-primary)' }} />
                <span>{isIOS ? 'Install on iPhone / iPad' : 'Install Nova on Android'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 rounded-full hover:bg-black/5 cursor-pointer"
                style={{ color: 'var(--nova-muted)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-sm space-y-2 list-decimal pl-5" style={{ color: 'var(--nova-muted)' }}>
                <li>
                  Open Nova directly in <strong>Safari</strong>.
                </li>
                <li>
                  Tap the <strong>Share</strong> icon in the toolbar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
              </ol>
            ) : (
              <ol className="text-sm space-y-2 list-decimal pl-5" style={{ color: 'var(--nova-muted)' }}>
                <li>
                  Open the published Nova URL directly in <strong>Chrome on Android</strong>.
                </li>
                <li>
                  Tap the <strong>⋮ menu</strong> in the top-right corner of Chrome.
                </li>
                <li>
                  Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>) to
                  install Nova as a standalone Android app.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full py-2.5 rounded-full text-sm font-medium text-white cursor-pointer"
              style={{ backgroundColor: 'var(--nova-primary)' }}
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-full bg-amber-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      <span>Offline — saved chats, docs &amp; memories remain available</span>
    </div>
  );
};
