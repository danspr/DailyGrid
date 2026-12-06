import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  MapPin,
  RefreshCw,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  PRAYER_NAMES,
  type DailyPrayerTimes,
  type PrayerLog,
  type PrayerName,
  type UserSettings,
} from '../types/app';
import {
  formatDateKey,
  getActivePoliteNudge,
  getNextPrayerInfo,
  getPrayerTimesForDate,
  parseDateKey,
  parseTimeToMinutes,
  reverseGeocodeCity,
  shiftTimeMinutes,
} from '../services/prayerTimes';
import type { InAppAlertEvent } from '../services/notifications';
import { PrayerCharts } from './PrayerCharts';
import { ConfirmDialog } from './ConfirmDialog';
import { useBodyScrollLock } from '../utils/scrollLock';

interface PrayerViewProps {
  settings: UserSettings;
  logs: PrayerLog[];
  activeAlert: InAppAlertEvent | null;
  onDismissAlert: () => void;
  onTogglePrayer: (dateKey: string, prayerName: PrayerName, scheduledTime: string) => Promise<void>;
  onBulkCompletePrayers: (
    dateKey: string,
    items: { prayerName: PrayerName; scheduledTime: string }[]
  ) => Promise<void>;
  onDeletePrayerLogs: (ids: string[]) => Promise<void>;
  onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  onOpenSettings: () => void;
}

export const PrayerView: React.FC<PrayerViewProps> = ({
  settings,
  logs,
  activeAlert,
  onDismissAlert,
  onTogglePrayer,
  onBulkCompletePrayers,
  onDeletePrayerLogs,
  onUpdateSettings,
  onOpenSettings,
}) => {
  const [now, setNow] = useState(() => new Date());
  const todayKey = useMemo(() => formatDateKey(now), [now]);
  const [selectedDate, setSelectedDate] = useState<string>(() => formatDateKey(new Date()));
  const [times, setTimes] = useState<DailyPrayerTimes | null>(null);
  const [loadingTimes, setLoadingTimes] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationMsg, setLocationMsg] = useState<string | null>(null);
  const [snoozedPrayer, setSnoozedPrayer] = useState<string | null>(null);

  const [showProgressModal, setShowProgressModal] = useState(false);
  useBodyScrollLock(showProgressModal);

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedPrayers, setSelectedPrayers] = useState<Set<PrayerName>>(new Set());
  const [confirmDeleteState, setConfirmDeleteState] = useState<{
    open: boolean;
    ids: string[];
    title: string;
    message: string;
  }>({ open: false, ids: [], title: '', message: '' });

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingTimes(true);
    getPrayerTimesForDate(selectedDate, settings)
      .then((res) => {
        if (active) setTimes(res);
      })
      .finally(() => {
        if (active) setLoadingTimes(false);
      });
    return () => {
      active = false;
    };
  }, [
    selectedDate,
    settings.latitude,
    settings.longitude,
    settings.calculation_method,
    settings.madhab,
  ]);

  useEffect(() => {
    setSelectedPrayers(new Set());
  }, [selectedDate]);

  const dateScrollerDays = useMemo(() => {
    const base = new Date();
    const list: { dateKey: string; weekday: string; dayNum: string; isToday: boolean }[] = [];
    for (let i = -5; i <= 1; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      const key = formatDateKey(d);
      list.push({
        dateKey: key,
        weekday: d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 1),
        dayNum: String(d.getDate()),
        isToday: key === todayKey,
      });
    }
    return list;
  }, [todayKey]);

  const selectedDayLogs = useMemo(
    () => logs.filter((l) => l.date === selectedDate),
    [logs, selectedDate]
  );

  const todayLogs = useMemo(() => logs.filter((l) => l.date === todayKey), [logs, todayKey]);

  const completedCount = selectedDayLogs.filter((l) => l.completed === 1).length;

  const quickProgress = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of logs) {
      if (l.completed === 1) {
        map.set(l.date, (map.get(l.date) ?? 0) + 1);
      }
    }
    let weeklyCompleted = 0;
    const today = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      weeklyCompleted += map.get(formatDateKey(d)) ?? 0;
    }
    let streak = 0;
    for (let i = 0; i < 90; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const cnt = map.get(formatDateKey(d)) ?? 0;
      if (cnt === 5) streak++;
      else if (i === 0) continue;
      else break;
    }
    return {
      weeklyPct: Math.round((weeklyCompleted / 35) * 100),
      weeklyCompleted,
      streak,
    };
  }, [logs]);

  const nextInfo = useMemo(() => {
    if (!times || selectedDate !== todayKey) return null;
    return getNextPrayerInfo(times, now);
  }, [times, selectedDate, todayKey, now]);

  const politeNudge = useMemo(() => {
    if (!times || selectedDate !== todayKey) return null;
    const nudge = getActivePoliteNudge(times, todayLogs, settings, now);
    if (nudge && snoozedPrayer === `${todayKey}_${nudge.prayerName}`) return null;
    return nudge;
  }, [times, selectedDate, todayKey, todayLogs, settings, now, snoozedPrayer]);

  const handleDetectLocation = () => {
    if (!('geolocation' in navigator)) {
      setLocationMsg('Geolocation unavailable.');
      return;
    }
    setLocating(true);
    setLocationMsg(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lng = Number(pos.coords.longitude.toFixed(4));
        const city = await reverseGeocodeCity(lat, lng);
        await onUpdateSettings({ latitude: lat, longitude: lng, city_name: city });
        const fresh = await getPrayerTimesForDate(
          selectedDate,
          {
            ...settings,
            latitude: lat,
            longitude: lng,
            city_name: city,
          },
          true
        );
        setTimes(fresh);
        setLocating(false);
        setLocationMsg(`Updated: ${city}`);
      },
      (err) => {
        setLocating(false);
        setLocationMsg(err.message || 'Location failed.');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const handleRefreshApiTimes = async () => {
    setLoadingTimes(true);
    const fresh = await getPrayerTimesForDate(selectedDate, settings, true);
    setTimes(fresh);
    setLoadingTimes(false);
  };

  const shiftSelectedDate = (delta: number) => {
    const d = parseDateKey(selectedDate);
    d.setDate(d.getDate() + delta);
    setSelectedDate(formatDateKey(d));
  };

  const togglePrayerSelected = (name: PrayerName) => {
    setSelectedPrayers((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleBulkComplete = async () => {
    if (!times || selectedPrayers.size === 0) return;
    const list = Array.from(selectedPrayers).map((prayerName) => ({
      prayerName,
      scheduledTime: times[prayerName],
    }));
    await onBulkCompletePrayers(selectedDate, list);
    setSelectedPrayers(new Set());
    setBulkMode(false);
  };

  const requestBulkDelete = () => {
    const idsToDelete = Array.from(selectedPrayers)
      .map((name) => selectedDayLogs.find((l) => l.prayer_name === name)?.id)
      .filter((id): id is string => Boolean(id));
    if (idsToDelete.length === 0) {
      setSelectedPrayers(new Set());
      setBulkMode(false);
      return;
    }
    setConfirmDeleteState({
      open: true,
      ids: idsToDelete,
      title: 'Delete Prayer Logs',
      message: `Remove ${idsToDelete.length} selected prayer activity ${
        idsToDelete.length === 1 ? 'log' : 'logs'
      } for ${selectedDate}?`,
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Compact Hero + Inline Progress Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 sm:gap-5 items-stretch">
        {/* Compact Purple Prayer Hero Card */}
        <div className="lg:col-span-2 bg-[#4C1D95] text-white rounded-2xl sm:rounded-3xl p-4 sm:p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-violet-100/90 min-w-0 truncate">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span className="font-medium truncate">{settings.city_name}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{times?.source === 'aladhan-api' ? 'Synced' : 'Offline'}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleDetectLocation}
                disabled={locating}
                className="min-h-[36px] px-2.5 py-1 rounded-xl bg-white/12 hover:bg-white/20 text-[11px] sm:text-xs font-medium text-white flex items-center gap-1 transition-colors whitespace-nowrap"
              >
                <Compass className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
                {locating ? 'Locating…' : 'GPS'}
              </button>
              <button
                type="button"
                onClick={handleRefreshApiTimes}
                disabled={loadingTimes}
                aria-label="Sync prayer times from API"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/12 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingTimes ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="my-3 sm:my-5 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] sm:text-xs font-medium text-violet-200">
                {selectedDate === todayKey ? 'Next Prayer' : selectedDate}
              </div>
              <h1 className="font-display text-xl sm:text-3xl font-semibold tracking-tight mt-0.5 truncate">
                {nextInfo ? `${nextInfo.nextPrayer} · ${nextInfo.nextTime}` : `${completedCount}/5 Completed`}
              </h1>
              {locationMsg && <p className="text-[11px] text-violet-200 mt-1">{locationMsg}</p>}
            </div>

            {nextInfo && (
              <div className="text-right shrink-0">
                <div className="text-[11px] text-violet-200">In</div>
                <div className="font-mono text-lg sm:text-2xl font-semibold tabular-nums tracking-tight">
                  {nextInfo.countdownText}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-300 transition-all duration-300"
                style={{ width: `${(completedCount / 5) * 100}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs text-violet-100/90">
              <span className="font-mono tabular-nums">
                {completedCount}/5 today · Alerts -{settings.before_minutes}m / +{settings.after_minutes}m
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="underline underline-offset-4 hover:text-white font-medium whitespace-nowrap"
              >
                Alerts
              </button>
            </div>
          </div>
        </div>

        {/* Compact Inline Progress Card */}
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="grid grid-cols-3 lg:grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-2.5 sm:p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">7-Day</div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-violet-700 dark:text-violet-400 mt-0.5">
                {quickProgress.weeklyPct}%
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-2.5 sm:p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Streak</div>
              <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {quickProgress.streak}d
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-2.5 sm:p-3 lg:col-span-2 flex lg:items-center flex-col lg:flex-row lg:justify-between">
              <span className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                Sunrise
              </span>
              <span className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 lg:mt-0">
                {times?.Sunrise ?? '--:--'}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowProgressModal(true)}
            className="w-full min-h-[42px] rounded-xl bg-slate-900 dark:bg-violet-700 hover:opacity-95 text-white text-xs sm:text-sm font-medium px-4 py-2 flex items-center justify-center gap-2 transition-opacity"
          >
            <BarChart3 className="w-4 h-4" />
            View Progress Charts
          </button>
        </div>
      </div>

      {/* Polite Nudge or Active Alert Banner */}
      {(activeAlert || politeNudge) && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-200">
              {activeAlert
                ? activeAlert.title
                : `Gentle reminder for ${politeNudge!.prayerName}`}
            </div>
            <p className="text-xs text-amber-800 dark:text-amber-300/90">
              {activeAlert
                ? activeAlert.message
                : `Adhan was at ${politeNudge!.scheduledTime} (${politeNudge!.minutesPast}m ago).`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {politeNudge && times && (
              <button
                type="button"
                onClick={() =>
                  onTogglePrayer(todayKey, politeNudge.prayerName, times[politeNudge.prayerName])
                }
                className="flex-1 sm:flex-none min-h-[40px] px-3.5 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium whitespace-nowrap"
              >
                Mark {politeNudge.prayerName} Done
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (activeAlert) onDismissAlert();
                if (politeNudge) setSnoozedPrayer(`${todayKey}_${politeNudge.prayerName}`);
              }}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-900 dark:text-amber-200 whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Compact One-Hand Date Scroller */}
      <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-2 sm:p-3">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => shiftSelectedDate(-1)}
            aria-label="Previous day"
            className="min-h-[40px] min-w-[36px] sm:min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <div className="grid grid-cols-7 gap-1 flex-1">
            {dateScrollerDays.map((d) => {
              const active = d.dateKey === selectedDate;
              return (
                <button
                  key={d.dateKey}
                  type="button"
                  onClick={() => setSelectedDate(d.dateKey)}
                  className={`min-h-[44px] py-1 rounded-xl flex flex-col items-center justify-center transition-colors ${
                    active
                      ? 'bg-violet-700 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className={`text-[10px] font-medium ${active ? 'text-violet-100' : 'text-slate-400'}`}>
                    {d.weekday}
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums">{d.dayNum}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => shiftSelectedDate(1)}
            aria-label="Next day"
            className="min-h-[40px] min-w-[36px] sm:min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>
        {selectedDate !== todayKey && (
          <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between px-2 text-xs text-slate-500">
            <span>{selectedDate}</span>
            <button
              type="button"
              onClick={() => setSelectedDate(todayKey)}
              className="font-medium text-violet-700 dark:text-violet-400 hover:underline"
            >
              Jump to Today
            </button>
          </div>
        )}
      </div>

      {/* Compact Daily Prayers Checklist */}
      <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              Daily Prayers
            </h2>
            <div className="font-mono text-[11px] sm:text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {completedCount} of 5 completed
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {bulkMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedPrayers.size === PRAYER_NAMES.length) {
                      setSelectedPrayers(new Set());
                    } else {
                      setSelectedPrayers(new Set(PRAYER_NAMES));
                    }
                  }}
                  className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {selectedPrayers.size === PRAYER_NAMES.length ? 'None' : 'All'}
                </button>
                {selectedPrayers.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleBulkComplete}
                      className="min-h-[34px] px-2.5 rounded-xl bg-violet-700 text-white text-xs font-medium"
                    >
                      Done ({selectedPrayers.size})
                    </button>
                    <button
                      type="button"
                      onClick={requestBulkDelete}
                      className="min-h-[34px] px-2.5 rounded-xl bg-rose-600 text-white text-xs font-medium"
                    >
                      Delete
                    </button>
                  </>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setBulkMode((v) => !v);
                setSelectedPrayers(new Set());
              }}
              className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {bulkMode ? 'Cancel' : 'Select'}
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {PRAYER_NAMES.map((name) => {
            const scheduled = times ? times[name] : '--:--';
            const log = selectedDayLogs.find((l) => l.prayer_name === name);
            const isCompleted = log?.completed === 1;
            const isNext = nextInfo?.nextPrayer === name && selectedDate === todayKey;
            const nowMins = now.getHours() * 60 + now.getMinutes();
            const prayerMins = times ? parseTimeToMinutes(scheduled) : 0;
            const hasPassed =
              selectedDate < todayKey ||
              (selectedDate === todayKey && times !== null && nowMins >= prayerMins);

            const beforeAlertTime =
              times && settings.before_minutes > 0
                ? shiftTimeMinutes(scheduled, -settings.before_minutes)
                : null;
            const afterAlertTime =
              times && settings.after_minutes > 0
                ? shiftTimeMinutes(scheduled, settings.after_minutes)
                : null;

            const isCheckedForBulk = selectedPrayers.has(name);

            return (
              <div
                key={name}
                className={`w-full min-h-[58px] px-4 py-2.5 flex items-center justify-between gap-2.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                  isNext ? 'bg-violet-50/70 dark:bg-violet-950/20' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (bulkMode) {
                      togglePrayerSelected(name);
                    } else if (times) {
                      onTogglePrayer(selectedDate, name, scheduled);
                    }
                  }}
                  className="flex-1 flex items-center gap-3 min-w-0 text-left"
                >
                  {bulkMode ? (
                    <div className="w-9 h-9 flex items-center justify-center shrink-0 text-violet-700 dark:text-violet-400">
                      {isCheckedForBulk ? (
                        <CheckSquare className="w-5 h-5" />
                      ) : (
                        <Square className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                  ) : (
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        isCompleted
                          ? 'bg-violet-700 dark:bg-violet-500 text-white'
                          : isNext
                          ? 'border-2 border-violet-700 dark:border-violet-400 text-violet-700 dark:text-violet-400'
                          : 'border border-slate-300 dark:border-slate-700 text-slate-400'
                      }`}
                    >
                      {isCompleted ? <Check className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                        {name}
                      </span>
                      {isNext && (
                        <span className="text-[11px] font-medium text-violet-700 dark:text-violet-400">
                          · Next
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 truncate">
                      {isCompleted && log?.completed_at
                        ? `Done ${new Date(log.completed_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}${log.on_time ? ' · On time' : ''}`
                        : beforeAlertTime || afterAlertTime
                        ? `Alerts ${beforeAlertTime ?? '—'} / ${afterAlertTime ?? '—'}`
                        : hasPassed
                        ? 'Awaiting check'
                        : 'Scheduled'}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <div className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {scheduled}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isCompleted ? 'Done' : hasPassed ? 'Tap' : 'Soon'}
                    </div>
                  </div>

                  {!bulkMode && log && isCompleted && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmDeleteState({
                          open: true,
                          ids: [log.id],
                          title: `Remove ${name} Log`,
                          message: `Delete the completion log for ${name} on ${selectedDate}?`,
                        })
                      }
                      aria-label={`Delete ${name} prayer log`}
                      className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Fullscreen Progress Modal */}
      {showProgressModal && (
        <div
          className="fixed inset-0 z-50 bg-[#F8F9FA] dark:bg-[#0B1115] overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label="Prayer Progress Analytics"
        >
          <div className="sticky top-0 z-10 bg-white/90 dark:bg-[#0B1115]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 h-13 flex items-center justify-between">
            <span className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              Prayer Progress
            </span>
            <button
              type="button"
              onClick={() => setShowProgressModal(false)}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-8">
            <PrayerCharts logs={logs} />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteState.open}
        title={confirmDeleteState.title}
        message={confirmDeleteState.message}
        onCancel={() => setConfirmDeleteState((s) => ({ ...s, open: false }))}
        onConfirm={async () => {
          const ids = confirmDeleteState.ids;
          setConfirmDeleteState((s) => ({ ...s, open: false }));
          await onDeletePrayerLogs(ids);
          setSelectedPrayers(new Set());
          setBulkMode(false);
        }}
      />
    </div>
  );
};
