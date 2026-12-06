import {
  PRAYER_NAMES,
  type DailyPrayerTimes,
  type PrayerLog,
  type PrayerName,
  type RecurringBill,
  type UserSettings,
} from '../types/app';
import { formatDateKey, parseTimeToMinutes } from './prayerTimes';
import { getClampedDueInfo } from '../utils/budget';
import { formatMoney } from '../utils/currency';

const FIRED_STORAGE_KEY = 'dailygrid_fired_notifications_v1';

function getFiredSet(): Set<string> {
  try {
    const raw = sessionStorage.getItem(FIRED_STORAGE_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function markFired(key: string): void {
  try {
    const set = getFiredSet();
    set.add(key);
    sessionStorage.setItem(FIRED_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-100)));
  } catch {
    // Ignore storage issues
  }
}

export function playGentleChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const freqs = [528, 660, 792];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.9);
    });
  } catch {
    // Audio playback blocked before interaction
  }
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return await Notification.requestPermission();
}

export async function dispatchPushNotification(title: string, body: string, tag: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          tag,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      tag,
      icon: '/pwa-192x192.png',
    });
    return true;
  } catch {
    return false;
  }
}

export interface InAppAlertEvent {
  id: string;
  prayerName: PrayerName;
  type: 'before' | 'adhan' | 'after' | 'nudge';
  title: string;
  message: string;
}

export async function evaluatePrayerReminders(
  times: DailyPrayerTimes,
  todayLogs: PrayerLog[],
  settings: UserSettings,
  now: Date
): Promise<InAppAlertEvent | null> {
  const dateKey = formatDateKey(now);
  if (times.date !== dateKey) return null;

  const nowMins = now.getHours() * 60 + now.getMinutes();
  const completedSet = new Set(todayLogs.filter((l) => l.completed === 1).map((l) => l.prayer_name));
  const fired = getFiredSet();

  for (const name of PRAYER_NAMES) {
    if (completedSet.has(name)) continue;
    const prayerMins = parseTimeToMinutes(times[name]);
    const diff = nowMins - prayerMins; // negative = before adhan, positive = after adhan

    // 1. Before Adhan alert (within 1 min window)
    if (settings.before_minutes > 0 && diff === -settings.before_minutes) {
      const key = `${dateKey}_${name}_before`;
      if (!fired.has(key)) {
        markFired(key);
        const title = `${name} in ${settings.before_minutes} minutes`;
        const message = `Prepare for ${name} prayer at ${times[name]} (${settings.city_name}).`;
        if (settings.notifications_enabled) {
          await dispatchPushNotification(title, message, key);
          playGentleChime();
        }
        return { id: key, prayerName: name, type: 'before', title, message };
      }
    }

    // 2. At Adhan time
    if (diff === 0) {
      const key = `${dateKey}_${name}_adhan`;
      if (!fired.has(key)) {
        markFired(key);
        const title = `It is time for ${name}`;
        const message = `Adhan for ${name} at ${times[name]}.`;
        if (settings.notifications_enabled) {
          await dispatchPushNotification(title, message, key);
          playGentleChime();
        }
        return { id: key, prayerName: name, type: 'adhan', title, message };
      }
    }

    // 3. After Adhan reminder
    if (settings.after_minutes > 0 && diff === settings.after_minutes) {
      const key = `${dateKey}_${name}_after`;
      if (!fired.has(key)) {
        markFired(key);
        const title = `${name} reminder`;
        const message = `${settings.after_minutes} minutes since ${name} Adhan (${times[name]}). Mark it once completed.`;
        if (settings.notifications_enabled) {
          await dispatchPushNotification(title, message, key);
        }
        return { id: key, prayerName: name, type: 'after', title, message };
      }
    }

    // 4. Polite nudge reminder if still unchecked
    if (settings.nudge_enabled && settings.nudge_minutes > 0 && diff === settings.nudge_minutes) {
      const key = `${dateKey}_${name}_nudge`;
      if (!fired.has(key)) {
        markFired(key);
        const title = `Gentle reminder for ${name}`;
        const message = `Take a peaceful moment for ${name} (Adhan was at ${times[name]}) when you can.`;
        if (settings.notifications_enabled) {
          await dispatchPushNotification(title, message, key);
        }
        return { id: key, prayerName: name, type: 'nudge', title, message };
      }
    }
  }

  return null;
}

export interface InAppBillAlertEvent {
  id: string;
  billId: string;
  billTitle: string;
  amount: number;
  monthKey: string;
  dueDateKey: string;
  daysUntilDue: number;
  title: string;
  message: string;
}

export async function evaluateBillReminders(
  bills: RecurringBill[],
  currency: string,
  settings: UserSettings,
  now: Date
): Promise<InAppBillAlertEvent | null> {
  const dateKey = formatDateKey(now);
  const fired = getFiredSet();

  const sorted = [...bills]
    .filter((b) => b.is_active === 1)
    .sort((a, b) => a.due_day - b.due_day);

  for (const bill of sorted) {
    const dueInfo = getClampedDueInfo(bill.due_day, now);
    if (bill.last_paid_month === dueInfo.monthKey) continue;

    if (dueInfo.daysUntilDue <= bill.remind_days_before) {
      const key = `bill_${dateKey}_${bill.id}`;
      if (!fired.has(key)) {
        markFired(key);
        const amountLabel = formatMoney(bill.amount, currency);
        const title =
          dueInfo.daysUntilDue < 0
            ? `Overdue Bill: ${bill.title}`
            : dueInfo.daysUntilDue === 0
            ? `Bill Due Today: ${bill.title}`
            : `Upcoming Bill: ${bill.title}`;
        const message =
          dueInfo.daysUntilDue < 0
            ? `${amountLabel} was due on ${dueInfo.dateKey} (${Math.abs(dueInfo.daysUntilDue)}d ago).`
            : dueInfo.daysUntilDue === 0
            ? `${amountLabel} is due today (${dueInfo.dateKey}).`
            : `${amountLabel} is due in ${dueInfo.daysUntilDue} ${
                dueInfo.daysUntilDue === 1 ? 'day' : 'days'
              } (${dueInfo.dateKey}).`;

        if (settings.notifications_enabled) {
          await dispatchPushNotification(title, message, key);
        }

        return {
          id: key,
          billId: bill.id,
          billTitle: bill.title,
          amount: bill.amount,
          monthKey: dueInfo.monthKey,
          dueDateKey: dueInfo.dateKey,
          daysUntilDue: dueInfo.daysUntilDue,
          title,
          message,
        };
      }
    }
  }

  return null;
}
