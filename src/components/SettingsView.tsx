import React, { useState } from 'react';
import {
  Bell,
  BellRing,
  Compass,
  Database,
  Download,
  KeyRound,
  LogOut,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import type {
  AuthUser,
  CalculationMethodId,
  LocalAccount,
  UserSettings,
} from '../types/app';
import { reverseGeocodeCity } from '../services/prayerTimes';
import {
  exportSqliteFile,
  saveLocalAccountCredential,
  updateLocalAccountSettings,
  verifyLocalAccountPassword,
} from '../db/localSqlite';
import {
  dispatchPushNotification,
  getNotificationPermission,
  playGentleChime,
  requestNotificationPermission,
} from '../services/notifications';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  settings: UserSettings;
  currentUser: AuthUser;
  currentAccount: LocalAccount;
  authToken: string | null;
  isOnline: boolean;
  pendingSyncCount: number;
  lastSyncedAt: string | null;
  syncing: boolean;
  onUpdateSettings: (patch: Partial<UserSettings>, toastLabel?: string) => Promise<void>;
  onAccountUpdated: (account: LocalAccount) => void;
  onSignOut: () => void;
  onNotify: (text: string) => void;
  onManualSync: () => Promise<void>;
}

const CALC_METHODS: { id: CalculationMethodId; label: string }[] = [
  { id: 'Kemenag', label: 'Kemenag / Indonesia' },
  { id: 'Singapore', label: 'MUIS Singapore / Malaysia' },
  { id: 'MuslimWorldLeague', label: 'Muslim World League (MWL)' },
  { id: 'NorthAmerica', label: 'ISNA (North America)' },
  { id: 'Egyptian', label: 'Egyptian General Authority' },
  { id: 'UmmAlQura', label: 'Umm al-Qura (Makkah)' },
  { id: 'Karachi', label: 'University of Islamic Sciences, Karachi' },
  { id: 'Dubai', label: 'Dubai / UAE' },
];

const CURRENCIES = ['USD', 'IDR', 'MYR', 'SGD', 'EUR', 'GBP', 'SAR', 'AED', 'AUD', 'JPY'];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  currentUser,
  currentAccount,
  authToken,
  isOnline,
  pendingSyncCount,
  lastSyncedAt,
  syncing,
  onUpdateSettings,
  onAccountUpdated,
  onSignOut,
  onNotify,
  onManualSync,
}) => {
  const [cityInput, setCityInput] = useState(settings.city_name);
  const [latInput, setLatInput] = useState(String(settings.latitude));
  const [lngInput, setLngInput] = useState(String(settings.longitude));
  const [locating, setLocating] = useState(false);
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  const [showPassForm, setShowPassForm] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passHint, setPassHint] = useState(currentAccount.hint);
  const [passError, setPassError] = useState<string | null>(null);
  const [savingPass, setSavingPass] = useState(false);

  const handleDetectGPS = () => {
    if (!('geolocation' in navigator)) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lng = Number(pos.coords.longitude.toFixed(4));
        const city = await reverseGeocodeCity(lat, lng);
        setLatInput(String(lat));
        setLngInput(String(lng));
        setCityInput(city);
        await onUpdateSettings(
          { latitude: lat, longitude: lng, city_name: city },
          `Location updated to ${city}`
        );
        setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(latInput);
    const lng = Number(lngInput);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) return;
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) return;
    await onUpdateSettings(
      {
        city_name: cityInput.trim() || `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
        latitude: lat,
        longitude: lng,
      },
      'Prayer coordinates updated'
    );
  };

  const handleExportDb = async () => {
    const blob = await exportSqliteFile();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dailygrid-backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    if (currentUser.isEnvAdmin) {
      setPassError('Environment admin password is managed via server Secrets.');
      return;
    }
    const localVerified = await verifyLocalAccountPassword(currentAccount.username, currentPass);
    if (!localVerified) {
      setPassError('Current password is incorrect.');
      return;
    }
    if (newPass.length < 4) {
      setPassError('New password must be at least 4 characters.');
      return;
    }
    if (newPass !== confirmPass) {
      setPassError('New passwords do not match.');
      return;
    }
    setSavingPass(true);
    try {
      if (isOnline && authToken) {
        const res = await fetch('/api/auth/change-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ currentPassword: currentPass, newPassword: newPass }),
        });
        if (!res.ok) {
          const data = (await res.json()) as { error?: string };
          setPassError(data.error || 'Failed to update server password.');
          return;
        }
      }
      const updated = await saveLocalAccountCredential({
        username: currentAccount.username,
        displayName: currentAccount.display_name,
        role: currentAccount.role,
        password: newPass,
        hint: passHint,
        autoLockMinutes: currentAccount.auto_lock_minutes,
      });
      onAccountUpdated(updated);
      setCurrentPass('');
      setNewPass('');
      setConfirmPass('');
      setShowPassForm(false);
      onNotify('Password updated');
    } finally {
      setSavingPass(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings &amp; Prayer Alerts
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Prayer alerts, location, display, and SQLite sync
          </p>
        </div>

        <PWAInstallButton />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        {/* Prayer Alert & Notification Configuration */}
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Prayer Alert Notifications
            </h2>
            <Bell className="w-4 h-4 text-violet-700 dark:text-violet-400" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200">
                Push Notifications
              </div>
              <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                Status: {notifPerm}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {notifPerm !== 'granted' ? (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await requestNotificationPermission();
                    setNotifPerm(res);
                    if (res === 'granted') {
                      await onUpdateSettings(
                        { notifications_enabled: 1 },
                        'Push notifications enabled'
                      );
                    }
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-violet-700 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  Enable Alerts
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings(
                      { notifications_enabled: settings.notifications_enabled ? 0 : 1 },
                      settings.notifications_enabled
                        ? 'Prayer alerts paused'
                        : 'Prayer alerts enabled'
                    )
                  }
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-medium ${
                    settings.notifications_enabled
                      ? 'bg-violet-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {settings.notifications_enabled ? 'Alerts On' : 'Paused'}
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await dispatchPushNotification(
                    'DailyGrid Alert Check',
                    'Push reminders and gentle chimes are configured properly.',
                    'settings-test'
                  );
                  playGentleChime();
                }}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Test
              </button>
            </div>
          </div>

          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Remind Before Adhan
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[0, 5, 10, 15, 20, 30].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      onUpdateSettings(
                        { before_minutes: m },
                        m === 0 ? 'Before-Adhan alert turned off' : `Before-Adhan alert set to ${m}m`
                      )
                    }
                    className={`min-h-[36px] px-2.5 rounded-lg font-mono text-xs font-medium transition-colors ${
                      settings.before_minutes === m
                        ? 'bg-violet-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m === 0 ? 'Off' : `-${m}m`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Remind After Adhan
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[0, 10, 15, 20, 30, 45].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      onUpdateSettings(
                        { after_minutes: m },
                        m === 0 ? 'After-Adhan alert turned off' : `After-Adhan alert set to +${m}m`
                      )
                    }
                    className={`min-h-[36px] px-2.5 rounded-lg font-mono text-xs font-medium transition-colors ${
                      settings.after_minutes === m
                        ? 'bg-violet-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m === 0 ? 'Off' : `+${m}m`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Polite Nudge if Unchecked
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings(
                      { nudge_enabled: settings.nudge_enabled ? 0 : 1 },
                      settings.nudge_enabled ? 'Polite nudge paused' : 'Polite nudge enabled'
                    )
                  }
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors ${
                    settings.nudge_enabled
                      ? 'bg-violet-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {settings.nudge_enabled ? 'Enabled' : 'Paused'}
                </button>
                {settings.nudge_enabled === 1 && (
                  <select
                    aria-label="Nudge delay minutes"
                    value={settings.nudge_minutes}
                    onChange={(e) =>
                      onUpdateSettings(
                        { nudge_minutes: Number(e.target.value) },
                        `Nudge delay set to +${e.target.value}m`
                      )
                    }
                    className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono text-slate-800 dark:text-slate-200"
                  >
                    <option value={15}>+15 min</option>
                    <option value={25}>+25 min</option>
                    <option value={35}>+35 min</option>
                    <option value={45}>+45 min</option>
                    <option value={60}>+60 min</option>
                  </select>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Location & Prayer Calculation */}
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Location &amp; Calculation
            </h2>
            <button
              type="button"
              onClick={handleDetectGPS}
              disabled={locating}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium flex items-center gap-1.5"
            >
              <Compass className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
              {locating ? 'Locating…' : 'Use GPS'}
            </button>
          </div>

          <form onSubmit={handleSaveLocation} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                City / Label
              </label>
              <input
                type="text"
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Latitude
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Longitude
                </label>
                <input
                  type="number"
                  step="0.0001"
                  value={lngInput}
                  onChange={(e) => setLngInput(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Save Coordinates
            </button>
          </form>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Calculation Method
              </label>
              <select
                value={settings.calculation_method}
                onChange={(e) =>
                  onUpdateSettings(
                    { calculation_method: e.target.value as CalculationMethodId },
                    'Calculation method updated'
                  )
                }
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              >
                {CALC_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Asr Juristic Method
              </label>
              <select
                value={settings.madhab}
                onChange={(e) =>
                  onUpdateSettings(
                    { madhab: e.target.value as 'Shafi' | 'Hanafi' },
                    'Asr juristic method updated'
                  )
                }
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="Shafi">Standard (Shafi)</option>
                <option value="Hanafi">Hanafi</option>
              </select>
            </div>
          </div>
        </div>

        {/* Display & Currency */}
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-3.5">
          <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
            Display &amp; Currency
          </h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Currency
              </label>
              <select
                value={settings.currency}
                onChange={(e) =>
                  onUpdateSettings(
                    { currency: e.target.value },
                    `Currency changed to ${e.target.value}`
                  )
                }
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm font-mono text-slate-900 dark:text-slate-100"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Theme
              </label>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings(
                    { dark_mode: settings.dark_mode ? 0 : 1 },
                    settings.dark_mode ? 'Switched to Light Mode' : 'Switched to Dark Mode'
                  )
                }
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-200 flex items-center justify-between"
              >
                <span>{settings.dark_mode ? 'Dark' : 'Light'}</span>
                {settings.dark_mode ? (
                  <Moon className="w-4 h-4 text-violet-400" />
                ) : (
                  <Sun className="w-4 h-4 text-amber-500" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* SQLite Sync & Backup */}
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              SQLite &amp; Auto-Sync
            </h2>
            <Database className="w-4 h-4 text-violet-700 dark:text-violet-400" />
          </div>

          <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
            <div>
              Status:{' '}
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {isOnline ? 'Online' : 'Offline (Local SQLite)'}
              </span>
            </div>
            <div className="font-mono tabular-nums">
              Pending edits: {pendingSyncCount}
            </div>
            <div className="font-mono tabular-nums truncate">
              Last sync: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'Never'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onManualSync}
              disabled={syncing || !isOnline}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>

            <button
              type="button"
              onClick={handleExportDb}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export .sqlite
            </button>
          </div>
        </div>

        {/* Account & Local Security */}
        <div className="lg:col-span-2 bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-violet-700 dark:text-violet-400" />
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                  Account &amp; Local Security
                </h2>
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Signed in as <span className="font-mono font-medium text-slate-800 dark:text-slate-200">@{currentUser.username}</span> ·{' '}
                <span className="capitalize">{currentUser.role}</span>
                {currentUser.isEnvAdmin ? ' · Managed by server env' : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[38px] px-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium flex items-center gap-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>

              {!currentUser.isEnvAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setPassHint(currentAccount.hint);
                    setPassError(null);
                    setShowPassForm((v) => !v);
                  }}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {showPassForm ? 'Close' : 'Change Password'}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Auto-Sign Out When Away
              </label>
              <select
                value={currentAccount.auto_lock_minutes}
                onChange={async (e) => {
                  const updated = await updateLocalAccountSettings(currentAccount.username, {
                    auto_lock_minutes: Number(e.target.value),
                  });
                  if (updated) {
                    onAccountUpdated(updated);
                    onNotify('Auto sign-out timer updated');
                  }
                }}
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
              >
                <option value={0}>Immediately on background</option>
                <option value={1}>After 1 minute</option>
                <option value={5}>After 5 minutes</option>
                <option value={15}>After 15 minutes</option>
                <option value={-1}>Manual sign out only</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Tenant Profile
              </label>
              <div className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2">
                <span className="font-medium truncate">{currentUser.displayName}</span>
                <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                  @{currentUser.username}
                </span>
              </div>
            </div>
          </div>

          {showPassForm && !currentUser.isEnvAdmin && (
            <form
              onSubmit={handleSaveNewPassword}
              className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPass}
                  onChange={(e) => setCurrentPass(e.target.value)}
                  placeholder="Current password"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  New Password (min 4 chars)
                </label>
                <input
                  type="password"
                  required
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="New password"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  placeholder="Confirm new password"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Hint (optional)
                </label>
                <input
                  type="text"
                  value={passHint}
                  onChange={(e) => setPassHint(e.target.value)}
                  placeholder="Optional cue"
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              {passError && (
                <div className="sm:col-span-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {passError}
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={savingPass}
                  className="min-h-[40px] px-4 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium disabled:opacity-50"
                >
                  {savingPass ? 'Updating…' : 'Save Password'}
                </button>
              </div>
            </form>
          )}

        </div>
      </div>
    </div>
  );
};
