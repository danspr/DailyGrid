import React, { useMemo, useState } from 'react';
import { PRAYER_NAMES, type PrayerLog, type PrayerName } from '../types/app';
import { formatDateKey } from '../services/prayerTimes';

interface PrayerChartsProps {
  logs: PrayerLog[];
}

export const PrayerCharts: React.FC<PrayerChartsProps> = ({ logs }) => {
  const [range, setRange] = useState<'weekly' | 'monthly'>('weekly');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const logsByDate = useMemo(() => {
    const map = new Map<string, Set<PrayerName>>();
    const onTimeMap = new Map<string, number>();
    for (const log of logs) {
      if (log.completed === 1) {
        if (!map.has(log.date)) map.set(log.date, new Set());
        map.get(log.date)!.add(log.prayer_name);
        if (log.on_time === 1) {
          onTimeMap.set(log.date, (onTimeMap.get(log.date) ?? 0) + 1);
        }
      }
    }
    return { map, onTimeMap };
  }, [logs]);

  const stats = useMemo(() => {
    const daysCount = range === 'weekly' ? 7 : 30;
    const today = new Date();
    const series: {
      dateKey: string;
      shortLabel: string;
      dayNum: string;
      count: number;
      onTimeCount: number;
      prayers: Set<PrayerName>;
    }[] = [];

    for (let i = daysCount - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = formatDateKey(d);
      const prayers = logsByDate.map.get(key) ?? new Set<PrayerName>();
      series.push({
        dateKey: key,
        shortLabel: d.toLocaleDateString('en-US', { weekday: 'short' }),
        dayNum: String(d.getDate()),
        count: prayers.size,
        onTimeCount: logsByDate.onTimeMap.get(key) ?? 0,
        prayers,
      });
    }

    const totalPossible = daysCount * 5;
    const totalCompleted = series.reduce((acc, s) => acc + s.count, 0);
    const totalOnTime = series.reduce((acc, s) => acc + s.onTimeCount, 0);
    const completionPct = Math.round((totalCompleted / totalPossible) * 100);
    const perfectDays = series.filter((s) => s.count === 5).length;

    let currentStreak = 0;
    for (let i = 0; i < 90; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = formatDateKey(d);
      const count = logsByDate.map.get(key)?.size ?? 0;
      if (count === 5) {
        currentStreak++;
      } else if (i === 0) {
        continue;
      } else {
        break;
      }
    }

    const perPrayer = PRAYER_NAMES.map((name) => {
      const done = series.filter((s) => s.prayers.has(name)).length;
      return {
        name,
        done,
        pct: Math.round((done / daysCount) * 100),
      };
    });

    return {
      daysCount,
      series,
      totalCompleted,
      totalPossible,
      totalOnTime,
      completionPct,
      perfectDays,
      currentStreak,
      perPrayer,
    };
  }, [logsByDate, range]);

  const activeDay = useMemo(() => {
    if (!selectedDay) return stats.series[stats.series.length - 1];
    return stats.series.find((s) => s.dateKey === selectedDay) ?? stats.series[stats.series.length - 1];
  }, [selectedDay, stats.series]);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header + Segmented Range Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Prayer Consistency
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {stats.daysCount}-day habit summary · Saved in SQLite
          </p>
        </div>

        <div
          className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl self-start sm:self-auto"
          role="tablist"
          aria-label="Chart timeframe"
        >
          <button
            type="button"
            role="tab"
            aria-selected={range === 'weekly'}
            onClick={() => setRange('weekly')}
            className={`min-h-[38px] px-3.5 py-1 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              range === 'weekly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Weekly
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={range === 'monthly'}
            onClick={() => setRange('monthly')}
            className={`min-h-[38px] px-3.5 py-1 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              range === 'monthly'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Monthly
          </button>
        </div>
      </div>

      {/* Compact Top KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Completion Rate</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-lg sm:text-2xl font-semibold tabular-nums text-violet-700 dark:text-violet-400">
              {stats.completionPct}%
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {stats.totalCompleted}/{stats.totalPossible}
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Current Streak</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-lg sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stats.currentStreak}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
              {stats.currentStreak === 1 ? 'day' : 'days'} 5/5
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Perfect Days</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-lg sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stats.perfectDays}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              of {stats.daysCount}d
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">On-Time</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono text-lg sm:text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stats.totalOnTime}
            </span>
            <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">prayers</span>
          </div>
        </div>
      </div>

      {/* Main Chart Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                {range === 'weekly' ? '7-Day Daily Completion' : '30-Day Trend & Heatmap'}
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tap a day to inspect
              </p>
            </div>
            {activeDay && (
              <div className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                {activeDay.dateKey} · {activeDay.count}/5
              </div>
            )}
          </div>

          {range === 'weekly' ? (
            <div className="grid grid-cols-7 gap-1.5 sm:gap-3 items-end h-40 sm:h-48 pt-2">
              {stats.series.map((day) => {
                const pct = (day.count / 5) * 100;
                const isSelected = activeDay?.dateKey === day.dateKey;
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    onClick={() => setSelectedDay(day.dateKey)}
                    className="group flex flex-col items-center h-full justify-end focus:outline-none"
                  >
                    <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400 mb-1">
                      {day.count}/5
                    </span>
                    <div
                      className={`w-full max-w-[38px] h-28 sm:h-32 rounded-xl bg-slate-100 dark:bg-slate-800/70 p-1 flex flex-col justify-end transition-all ${
                        isSelected ? 'ring-2 ring-violet-700 dark:ring-violet-400' : ''
                      }`}
                    >
                      <div
                        className={`w-full rounded-lg transition-all duration-300 ${
                          day.count === 5
                            ? 'bg-violet-700 dark:bg-violet-500'
                            : day.count > 0
                            ? 'bg-violet-500/75 dark:bg-violet-600/80'
                            : 'bg-transparent'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="mt-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                      {day.shortLabel.slice(0, 2)}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {day.dayNum}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="w-full h-32 sm:h-40">
                <svg
                  viewBox="0 0 600 140"
                  className="w-full h-full overflow-visible"
                  role="img"
                  aria-label="30-day prayer completion chart"
                >
                  {[0, 1, 2, 3, 4, 5].map((tick) => {
                    const y = 120 - (tick / 5) * 100;
                    return (
                      <g key={tick}>
                        <line
                          x1={24}
                          x2={592}
                          y1={y}
                          y2={y}
                          stroke="currentColor"
                          className="text-slate-200 dark:text-slate-800"
                          strokeDasharray={tick === 0 ? undefined : '3 3'}
                        />
                        <text x={8} y={y + 4} className="fill-slate-400 text-[10px] font-mono">
                          {tick}
                        </text>
                      </g>
                    );
                  })}
                  {stats.series.map((day, i) => {
                    const barW = 13;
                    const gap = 5.8;
                    const x = 30 + i * (barW + gap);
                    const h = (day.count / 5) * 100;
                    const y = 120 - h;
                    const isSelected = activeDay?.dateKey === day.dateKey;
                    return (
                      <g
                        key={day.dateKey}
                        className="cursor-pointer"
                        onClick={() => setSelectedDay(day.dateKey)}
                      >
                        <rect
                          x={x}
                          y={20}
                          width={barW}
                          height={100}
                          rx={4}
                          className="fill-slate-100 dark:fill-slate-800/60"
                        />
                        {h > 0 && (
                          <rect
                            x={x}
                            y={y}
                            width={barW}
                            height={h}
                            rx={4}
                            className={
                              day.count === 5
                                ? 'fill-violet-700 dark:fill-violet-500'
                                : 'fill-violet-500/70 dark:fill-violet-600/75'
                            }
                          />
                        )}
                        {isSelected && (
                          <rect
                            x={x - 1.5}
                            y={18.5}
                            width={barW + 3}
                            height={103}
                            rx={5}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.5}
                            className="text-slate-900 dark:text-white"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>

              <div className="grid grid-cols-10 gap-1">
                {stats.series.map((day) => {
                  const isSelected = activeDay?.dateKey === day.dateKey;
                  let tone = 'bg-slate-100 dark:bg-slate-800 text-slate-500';
                  if (day.count === 5) tone = 'bg-violet-700 dark:bg-violet-500 text-white';
                  else if (day.count >= 3)
                    tone = 'bg-violet-500/65 dark:bg-violet-600/75 text-white';
                  else if (day.count >= 1)
                    tone =
                      'bg-violet-200 dark:bg-violet-900/80 text-violet-900 dark:text-violet-200';
                  return (
                    <button
                      key={day.dateKey}
                      type="button"
                      onClick={() => setSelectedDay(day.dateKey)}
                      title={`${day.dateKey}: ${day.count}/5`}
                      className={`h-8 rounded-lg font-mono text-[10px] tabular-nums flex items-center justify-center transition-transform active:scale-95 ${tone} ${
                        isSelected
                          ? 'ring-2 ring-slate-900 dark:ring-white ring-offset-1 dark:ring-offset-slate-900'
                          : ''
                      }`}
                    >
                      {day.dayNum}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeDay && (
            <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-400">
                {activeDay.dateKey}
              </span>
              <div className="flex flex-wrap items-center gap-2.5 text-[11px] sm:text-xs">
                {PRAYER_NAMES.map((p) => {
                  const done = activeDay.prayers.has(p);
                  return (
                    <span
                      key={p}
                      className={`font-medium ${
                        done
                          ? 'text-violet-700 dark:text-violet-400'
                          : 'text-slate-400 dark:text-slate-600 line-through'
                      }`}
                    >
                      {p}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
            By Prayer
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
            Consistency over {stats.daysCount} days
          </p>

          <div className="space-y-3">
            {stats.perPrayer.map((item) => (
              <div key={item.name} className="space-y-1">
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{item.name}</span>
                  <span className="font-mono text-[11px] sm:text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {item.done}/{stats.daysCount} · {item.pct}%
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-violet-700 dark:bg-violet-500 transition-all duration-300"
                    style={{ width: `${item.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
