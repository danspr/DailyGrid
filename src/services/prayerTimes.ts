import { CalculationMethod, Coordinates, Madhab, PrayerTimes } from 'adhan';
import { cachePrayerTimes, getCachedPrayerTimes } from '../db/localSqlite';
import {
  PRAYER_NAMES,
  type CalculationMethodId,
  type DailyPrayerTimes,
  type PrayerLog,
  type PrayerName,
  type UserSettings,
} from '../types/app';

export function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function formatHHMM(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const clean = hhmm.split(' ')[0] ?? '00:00';
  const [h, m] = clean.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function shiftTimeMinutes(hhmm: string, deltaMinutes: number): string {
  const total = (parseTimeToMinutes(hhmm) + deltaMinutes + 1440) % 1440;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function getAdhanParams(methodId: CalculationMethodId, madhab: 'Shafi' | 'Hanafi') {
  let params;
  switch (methodId) {
    case 'NorthAmerica':
      params = CalculationMethod.NorthAmerica();
      break;
    case 'Egyptian':
      params = CalculationMethod.Egyptian();
      break;
    case 'UmmAlQura':
      params = CalculationMethod.UmmAlQura();
      break;
    case 'Karachi':
      params = CalculationMethod.Karachi();
      break;
    case 'Singapore':
    case 'Kemenag':
      params = CalculationMethod.Singapore();
      break;
    case 'Dubai':
      params = CalculationMethod.Dubai();
      break;
    case 'MuslimWorldLeague':
    default:
      params = CalculationMethod.MuslimWorldLeague();
      break;
  }
  params.madhab = madhab === 'Hanafi' ? Madhab.Hanafi : Madhab.Shafi;
  return params;
}

const ALADHAN_METHOD_MAP: Record<CalculationMethodId, number> = {
  MuslimWorldLeague: 3,
  NorthAmerica: 2,
  Egyptian: 5,
  UmmAlQura: 4,
  Karachi: 1,
  Singapore: 11,
  Kemenag: 20,
  Dubai: 16,
};

export function computeLocalPrayerTimes(dateKey: string, settings: UserSettings): DailyPrayerTimes {
  const dateObj = parseDateKey(dateKey);
  const coords = new Coordinates(settings.latitude, settings.longitude);
  const params = getAdhanParams(settings.calculation_method, settings.madhab);
  const pt = new PrayerTimes(coords, dateObj, params);

  return {
    date: dateKey,
    Fajr: formatHHMM(pt.fajr),
    Sunrise: formatHHMM(pt.sunrise),
    Dhuhr: formatHHMM(pt.dhuhr),
    Asr: formatHHMM(pt.asr),
    Maghrib: formatHHMM(pt.maghrib),
    Isha: formatHHMM(pt.isha),
    source: 'local-adhan',
    synced_at: new Date().toISOString(),
  };
}

export async function getPrayerTimesForDate(
  dateKey: string,
  settings: UserSettings,
  forceApiSync = false
): Promise<DailyPrayerTimes> {
  const locationKey = `${settings.latitude.toFixed(3)},${settings.longitude.toFixed(3)},${settings.calculation_method},${settings.madhab}`;

  const cached = await getCachedPrayerTimes(dateKey, locationKey);
  if (cached && (!forceApiSync || cached.source === 'aladhan-api')) {
    return cached;
  }

  // Try Aladhan API if online
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const [y, m, d] = dateKey.split('-');
      const methodNum = ALADHAN_METHOD_MAP[settings.calculation_method] ?? 3;
      const school = settings.madhab === 'Hanafi' ? 1 : 0;
      const url = `https://api.aladhan.com/v1/timings/${d}-${m}-${y}?latitude=${encodeURIComponent(
        settings.latitude
      )}&longitude=${encodeURIComponent(settings.longitude)}&method=${methodNum}&school=${school}`;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);

      if (res.ok) {
        const json = await res.json();
        const t = json?.data?.timings;
        if (t && t.Fajr && t.Dhuhr && t.Asr && t.Maghrib && t.Isha) {
          const stripTz = (s: string) => String(s).split(' ')[0].slice(0, 5);
          const apiTimes: DailyPrayerTimes = {
            date: dateKey,
            Fajr: stripTz(t.Fajr),
            Sunrise: stripTz(t.Sunrise || '06:00'),
            Dhuhr: stripTz(t.Dhuhr),
            Asr: stripTz(t.Asr),
            Maghrib: stripTz(t.Maghrib),
            Isha: stripTz(t.Isha),
            source: 'aladhan-api',
            synced_at: new Date().toISOString(),
          };
          await cachePrayerTimes(apiTimes, locationKey);
          return apiTimes;
        }
      }
    } catch {
      // Fall back smoothly to local astronomical calculation
    }
  }

  const localTimes = computeLocalPrayerTimes(dateKey, settings);
  await cachePrayerTimes(localTimes, locationKey);
  return localTimes;
}

export interface NextPrayerInfo {
  nextPrayer: PrayerName;
  nextTime: string;
  countdownText: string;
  currentPrayer: PrayerName | null;
  secondsRemaining: number;
}

export function getNextPrayerInfo(times: DailyPrayerTimes, now: Date): NextPrayerInfo {
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();

  const entries = PRAYER_NAMES.map((name) => {
    const mins = parseTimeToMinutes(times[name]);
    return { name, time: times[name], sec: mins * 60 };
  });

  let currentPrayer: PrayerName | null = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (nowSec >= entries[i].sec) {
      currentPrayer = entries[i].name;
      break;
    }
  }

  const next = entries.find((e) => e.sec > nowSec);
  let target = next;
  let diffSec = 0;

  if (target) {
    diffSec = target.sec - nowSec;
  } else {
    // Next prayer is tomorrow's Fajr
    target = entries[0];
    diffSec = 86400 - nowSec + target.sec;
  }

  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const countdownText = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  return {
    nextPrayer: target.name,
    nextTime: target.time,
    countdownText,
    currentPrayer,
    secondsRemaining: diffSec,
  };
}

export interface PoliteNudgeItem {
  prayerName: PrayerName;
  scheduledTime: string;
  minutesPast: number;
}

export function getActivePoliteNudge(
  times: DailyPrayerTimes,
  todayLogs: PrayerLog[],
  settings: UserSettings,
  now: Date
): PoliteNudgeItem | null {
  if (!settings.nudge_enabled) return null;
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const completedSet = new Set(todayLogs.filter((l) => l.completed === 1).map((l) => l.prayer_name));

  // Check from most recent passed prayer backwards
  for (let i = PRAYER_NAMES.length - 1; i >= 0; i--) {
    const name = PRAYER_NAMES[i];
    if (completedSet.has(name)) continue;
    const prayerMins = parseTimeToMinutes(times[name]);
    const diff = nowMins - prayerMins;
    if (diff >= settings.nudge_minutes) {
      return {
        prayerName: name,
        scheduledTime: times[name],
        minutesPast: diff,
      };
    }
  }
  return null;
}

export async function reverseGeocodeCity(lat: number, lng: number): Promise<string> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
    const data = await res.json();
    const addr = data?.address;
    const place = addr?.city || addr?.town || addr?.village || addr?.state_district || addr?.state;
    const country = addr?.country_code ? String(addr.country_code).toUpperCase() : '';
    if (place) return country ? `${place}, ${country}` : String(place);
  } catch {
    // Ignore network lookup failure
  }
  return `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
}
