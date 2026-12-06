import React, { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, User } from 'lucide-react';
import type { AuthStatus, AuthUser, LocalAccount } from '../types/app';
import {
  getLocalAccount,
  saveLocalAccountCredential,
  updateLocalAccountDetails,
  verifyLocalAccountPassword,
} from '../db/localSqlite';
import { BrandLogo } from './BrandLogo';

interface LocalAuthGateProps {
  localAccounts: LocalAccount[];
  isOnline: boolean;
  onAuthenticated: (result: {
    user: AuthUser;
    token: string | null;
    account: LocalAccount;
  }) => void;
}

export const LocalAuthGate: React.FC<LocalAuthGateProps> = ({
  localAccounts,
  isOnline,
  onAuthenticated,
}) => {
  const [serverStatus, setServerStatus] = useState<AuthStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);

  const [username, setUsername] = useState(() =>
    localAccounts.length === 1 ? localAccounts[0].username : ''
  );
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [hint, setHint] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const remainingCooldown = Math.max(0, Math.ceil((cooldownUntil - nowMs) / 1000));

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);

    (async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (active) setCheckingStatus(false);
        return;
      }
      try {
        const res = await fetch('/api/auth/status', { signal: controller.signal });
        if (res.ok) {
          const data = (await res.json()) as AuthStatus;
          if (active) setServerStatus(data);
        }
      } catch {
        // Offline or server unreachable; local SQLite accounts remain usable
      } finally {
        clearTimeout(timeout);
        if (active) setCheckingStatus(false);
      }
    })();

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [isOnline]);

  const isFirstRunSetup = useMemo(() => {
    const hasLocalAdmin = localAccounts.some((acc) => acc.role === 'admin');
    if (hasLocalAdmin || localAccounts.length > 0) return false;
    if (serverStatus && (serverStatus.hasEnvAdmin || serverStatus.hasClaimedAdmin)) {
      return false;
    }
    return true;
  }, [localAccounts, serverStatus]);

  useEffect(() => {
    if (isFirstRunSetup && !username) {
      setUsername('admin');
    }
  }, [isFirstRunSetup, username]);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= cooldownUntil) {
        clearInterval(id);
      }
    }, 500);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  const matchedLocalAccount = useMemo(() => {
    const clean = username.trim().toLowerCase();
    return localAccounts.find((acc) => acc.username === clean) ?? null;
  }, [localAccounts, username]);

  const registerFailure = (msg?: string) => {
    const nextAttempts = failedAttempts + 1;
    setFailedAttempts(nextAttempts);
    setPassword('');
    if (nextAttempts >= 5) {
      const until = Date.now() + 15_000;
      setCooldownUntil(until);
      setNowMs(Date.now());
      setFailedAttempts(0);
      setError('Too many attempts. Wait 15 seconds before trying again.');
    } else {
      setError(msg || `Invalid username or password (${5 - nextAttempts} tries left).`);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanUser = username.trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
      setError('Username must be 3–32 characters (letters, numbers, ., _, -).');
      return;
    }
    if (password.length < 4) {
      setError('Password must be at least 4 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      let token: string | null = null;
      let user: AuthUser = {
        username: cleanUser,
        displayName: displayName.trim() || cleanUser,
        role: 'admin',
      };

      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const res = await fetch('/api/auth/bootstrap-admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: cleanUser,
              password,
              displayName: displayName.trim() || cleanUser,
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { token: string; user: AuthUser };
            token = data.token;
            user = data.user;
          } else if (res.status === 409) {
            const errData = (await res.json()) as { error?: string };
            setError(errData.error || 'Admin already exists. Please sign in.');
            setServerStatus({ hasEnvAdmin: false, hasClaimedAdmin: true, userCount: 1 });
            setBusy(false);
            return;
          } else if (res.status >= 400 && res.status < 500) {
            const errData = (await res.json()) as { error?: string };
            setError(errData.error || 'Unable to create admin account.');
            setBusy(false);
            return;
          }
        } catch {
          // Offline during setup: proceed with local SQLite account creation
        }
      }

      const account = await saveLocalAccountCredential({
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        password,
        hint,
        autoLockMinutes: 5,
      });

      setPassword('');
      setConfirmPassword('');
      onAuthenticated({ user, token, account });
    } finally {
      setBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (remainingCooldown > 0) return;
    setError(null);

    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      setError('Enter both username and password.');
      return;
    }

    setBusy(true);
    try {
      // 1. When online, try authoritative server login first
      if (typeof navigator === 'undefined' || navigator.onLine) {
        try {
          const res = await fetch('/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: cleanUser, password }),
          });

          if (res.ok) {
            const data = (await res.json()) as { token: string; user: AuthUser };
            const account = await saveLocalAccountCredential({
              username: data.user.username,
              displayName: data.user.displayName,
              role: data.user.role,
              password,
              isActive: 1,
            });
            setPassword('');
            setFailedAttempts(0);
            onAuthenticated({ user: data.user, token: data.token, account });
            return;
          }

          if (res.status === 403) {
            const data = (await res.json()) as { error?: string };
            await updateLocalAccountDetails(cleanUser, { isActive: 0 });
            setPassword('');
            setError(data.error || 'Account is disabled. Contact your administrator.');
            return;
          }

          if (res.status === 429) {
            const data = (await res.json()) as { error?: string };
            setError(data.error || 'Too many attempts. Wait a minute.');
            return;
          }

          // If server doesn't have any admin yet (created offline earlier), check local & sync admin
          if (
            res.status === 401 &&
            serverStatus &&
            !serverStatus.hasEnvAdmin &&
            !serverStatus.hasClaimedAdmin
          ) {
            const localMatch = await verifyLocalAccountPassword(cleanUser, password);
            if (localMatch && localMatch.role === 'admin') {
              let syncedToken: string | null = null;
              try {
                const bootRes = await fetch('/api/auth/bootstrap-admin', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    username: localMatch.username,
                    password,
                    displayName: localMatch.display_name,
                  }),
                });
                if (bootRes.ok) {
                  const bootData = (await bootRes.json()) as { token: string };
                  syncedToken = bootData.token;
                }
              } catch {
                // Ignore if still unreachable
              }
              setPassword('');
              setFailedAttempts(0);
              onAuthenticated({
                user: {
                  username: localMatch.username,
                  displayName: localMatch.display_name,
                  role: localMatch.role,
                },
                token: syncedToken,
                account: localMatch,
              });
              return;
            }
          }

          registerFailure();
          return;
        } catch {
          // Network unreachable — fall through to offline local SQLite check
        }
      }

      // 2. Offline login via local SQLite PBKDF2 verifier
      const existingLocal = await getLocalAccount(cleanUser);
      if (existingLocal && existingLocal.is_active !== 1) {
        setPassword('');
        setError('Account is disabled. Contact your administrator.');
        return;
      }

      const localMatch = await verifyLocalAccountPassword(cleanUser, password);
      if (!localMatch) {
        registerFailure('Invalid username or password.');
        return;
      }

      setPassword('');
      setFailedAttempts(0);
      onAuthenticated({
        user: {
          username: localMatch.username,
          displayName: localMatch.display_name,
          role: localMatch.role,
        },
        token: null,
        account: localMatch,
      });
    } finally {
      setBusy(false);
    }
  };

  if (checkingStatus) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1115] flex flex-col items-center justify-center gap-3 text-slate-500">
        <BrandLogo size="lg" />
        <div className="text-sm">Checking DailyGrid access…</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1115] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <BrandLogo size="lg" />
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {isFirstRunSetup ? 'Set Up DailyGrid Admin' : 'Sign In to DailyGrid'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isFirstRunSetup
                ? 'Create your local admin username and password for this device.'
                : 'Sign in with an account registered by your administrator.'}
            </p>
          </div>
        </div>

        <form
          onSubmit={isFirstRunSetup ? handleSetupSubmit : handleLoginSubmit}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Username
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                required
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setShowHint(false);
                }}
                disabled={busy || remainingCooldown > 0}
                placeholder="admin"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {isFirstRunSetup && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Display Name (optional)
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={busy}
                placeholder="Your name"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Password {isFirstRunSetup ? '(min 4 chars)' : ''}
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                required
                autoComplete={isFirstRunSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy || remainingCooldown > 0}
                placeholder="Enter password"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-3.5 pr-11 text-sm text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isFirstRunSetup && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Confirm Password
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={busy}
                  placeholder="Re-enter password"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Hint (optional)
                </label>
                <input
                  type="text"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  disabled={busy}
                  placeholder="Optional memory cue"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
            </>
          )}

          {!isFirstRunSetup && matchedLocalAccount?.hint && (
            <div className="text-xs">
              {showHint ? (
                <div className="rounded-xl bg-violet-50 dark:bg-violet-950/40 px-3 py-2 text-violet-900 dark:text-violet-200">
                  Hint: {matchedLocalAccount.hint}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowHint(true)}
                  className="text-violet-700 dark:text-violet-400 font-medium inline-flex items-center gap-1"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Show hint
                </button>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || remainingCooldown > 0}
            className="w-full min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
          >
            {isFirstRunSetup ? (
              <>
                <ShieldCheck className="w-4 h-4" />
                {busy ? 'Creating Account…' : 'Create Admin & Sign In'}
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                {remainingCooldown > 0
                  ? `Wait ${remainingCooldown}s`
                  : busy
                  ? 'Signing In…'
                  : 'Sign In'}
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
