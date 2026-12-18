'use client';

import React, { useState } from 'react';
import { useT } from '@/lib/i18n';
import type { AuthUserSummary } from './AppChrome';
import { BTN_PRIMARY, FIELD, LINK, Modal } from './ui';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (user: AuthUserSummary) => void;
}

const INPUT = `${FIELD} !bg-obsidian`;

export const AuthModal: React.FC<AuthModalProps> = ({ onClose, onAuthenticated }) => {
  const t = useT();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(mode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'login' ? { email, password } : { name, email, password }),
      });
      const data = (await res.json()) as { user?: AuthUserSummary; error?: string };
      if (!res.ok || !data.user) {
        setError(res.status === 429 ? t('auth.too_many') : data.error || t('auth.error_generic'));
        return;
      }
      onAuthenticated(data.user);
    } catch {
      setError(t('auth.error_generic'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal title={mode === 'login' ? t('auth.welcome_back') : t('auth.create_account')} testId="auth-modal" onClose={onClose}>
      <p className="text-[14px] text-textSecondary">{t('auth.sub_note')}</p>
      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'register' && (
          <label className="block space-y-1.5">
            <span>{t('auth.full_name')}</span>
            <input
              type="text"
              required
              autoComplete="name"
              data-testid="auth-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT}
            />
          </label>
        )}
        <label className="block space-y-1.5">
          <span>{t('auth.email')}</span>
          <input
            type="email"
            required
            autoComplete="email"
            data-testid="auth-email-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="block space-y-1.5">
          <span>{t('auth.password')}</span>
          <input
            type="password"
            required
            minLength={6}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            data-testid="auth-password-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={INPUT}
          />
        </label>
        {error && (
          <p role="alert" data-testid="auth-error-message" className="border border-status-fail/60 px-3 py-2.5 text-[14px] text-red-300">
            {error}
          </p>
        )}
        <button type="submit" disabled={submitting} data-testid="auth-submit-button" className={`${BTN_PRIMARY} w-full !min-h-[46px] lg:!min-h-[40px]`}>
          {mode === 'login' ? t('auth.sign_in') : t('auth.register')}
        </button>
      </form>
      <button
        type="button"
        data-testid="auth-mode-switch"
        onClick={() => {
          setMode(mode === 'login' ? 'register' : 'login');
          setError(null);
        }}
        className={`${LINK} self-center text-[14px]`}
      >
        {mode === 'login' ? t('auth.switch_to_register') : t('auth.switch_to_login')}
      </button>
    </Modal>
  );
};
