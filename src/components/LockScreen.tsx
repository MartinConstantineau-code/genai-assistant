import React, { useState } from 'react';
import { Lock, Sparkles } from 'lucide-react';
import { hashPin } from '../services/crypto';

const PIN_KEY = 'nova_pin_hash_v1';

export function getStoredPinHash(): string | null {
  try {
    return localStorage.getItem(PIN_KEY);
  } catch {
    return null;
  }
}

export async function setPin(pin: string): Promise<void> {
  const hash = await hashPin(pin);
  localStorage.setItem(PIN_KEY, hash);
}

export function clearPin(): void {
  localStorage.removeItem(PIN_KEY);
}

export const LockScreen: React.FC<{ onUnlock: () => void }> = ({ onUnlock }) => {
  const [pin, setPinInput] = useState('');
  const [error, setError] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const hash = await hashPin(pin);
    if (hash === getStoredPinHash()) {
      onUnlock();
    } else {
      setError(true);
      setPinInput('');
    }
  };

  return (
    <div
      className="h-[100dvh] w-screen flex items-center justify-center"
      style={{ backgroundColor: 'var(--nova-bg)' }}
    >
      <form
        onSubmit={submit}
        className="w-full max-w-xs rounded-2xl border p-6 space-y-4 text-center"
        style={{ backgroundColor: 'var(--nova-surface)', borderColor: 'var(--nova-border)' }}
      >
        <div
          className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
          style={{ backgroundColor: 'var(--nova-primary-container)', color: 'var(--nova-primary)' }}
        >
          <Sparkles className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-semibold" style={{ color: 'var(--nova-text)' }}>
          Nova is locked
        </h1>
        <input
          type="password"
          inputMode="numeric"
          autoFocus
          value={pin}
          onChange={(e) => {
            setPinInput(e.target.value);
            setError(false);
          }}
          placeholder="PIN"
          className="w-full text-center text-xl tracking-[0.4em] px-3 py-2.5 rounded-xl border bg-transparent outline-none"
          style={{
            borderColor: error ? '#dc2626' : 'var(--nova-border)',
            color: 'var(--nova-text)',
          }}
        />
        {error && <p className="text-xs text-red-600">Wrong PIN</p>}
        <button
          type="submit"
          className="w-full py-2.5 rounded-xl font-medium text-white cursor-pointer flex items-center justify-center gap-2"
          style={{ backgroundColor: 'var(--nova-primary)' }}
        >
          <Lock className="w-4 h-4" /> Unlock
        </button>
      </form>
    </div>
  );
};
