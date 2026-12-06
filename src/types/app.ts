export type PrayerName = 'Fajr' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha';

export const PRAYER_NAMES: PrayerName[] = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

export type CalculationMethodId =
  | 'MuslimWorldLeague'
  | 'NorthAmerica'
  | 'Egyptian'
  | 'UmmAlQura'
  | 'Karachi'
  | 'Singapore'
  | 'Kemenag'
  | 'Dubai';

export interface PrayerLog {
  id: string; // e.g. "2026-12-05_Fajr"
  date: string; // YYYY-MM-DD
  prayer_name: PrayerName;
  completed: number; // 0 or 1
  completed_at: string | null; // ISO string
  scheduled_time: string; // HH:mm
  on_time: number; // 0 or 1
  updated_at: string; // ISO string
  deleted: number; // 0 or 1
}

export interface UserSettings {
  id: string; // 'default'
  latitude: number;
  longitude: number;
  city_name: string;
  calculation_method: CalculationMethodId;
  madhab: 'Shafi' | 'Hanafi';
  before_minutes: number;
  after_minutes: number;
  nudge_enabled: number; // 0 or 1
  nudge_minutes: number;
  notifications_enabled: number; // 0 or 1
  currency: string;
  dark_mode: number; // 0 or 1
  updated_at: string;
}

export type WishlistPriority = 'low' | 'medium' | 'high';
export type WishlistStatus = 'planning' | 'saving' | 'ready' | 'purchased';

export interface WishlistItem {
  id: string;
  name: string;
  category: string;
  target_price: number;
  priority: WishlistPriority;
  target_date: string | null; // YYYY-MM-DD
  notes: string;
  status: WishlistStatus;
  purchased_at: string | null;
  updated_at: string;
  deleted: number;
}

export type IncomeSourceType = 'salary' | 'bonus' | 'freelance' | 'savings' | 'other';

export interface IncomeSource {
  id: string;
  title: string;
  source_type: IncomeSourceType;
  amount: number;
  expected_date: string; // YYYY-MM-DD
  is_received: number; // 0 or 1
  notes: string;
  updated_at: string;
  deleted: number;
}

export interface FundingAllocation {
  id: string;
  wishlist_item_id: string;
  income_source_id: string;
  allocated_amount: number;
  installment_date: string; // YYYY-MM-DD
  is_collected: number; // 0 or 1
  note: string;
  updated_at: string;
  deleted: number;
}
export type BillCategory =
  | 'electricity'
  | 'internet'
  | 'mobile'
  | 'subscription'
  | 'utilities'
  | 'other';

export interface RecurringBill {
  id: string;
  title: string;
  category: BillCategory;
  amount: number;
  due_day: number; // 1 - 31
  remind_days_before: number; // 0 - 14
  is_active: number; // 0 or 1
  last_paid_month: string | null; // YYYY-MM
  notes: string;
  updated_at: string;
  deleted: number;
}

export type StockStatus = 'stocked' | 'low' | 'out';

export interface RestockItem {
  id: string;
  name: string;
  category: string;
  quantity_label: string;
  estimated_price: number;
  is_consumable: number; // 0 or 1
  stock_status: StockStatus;
  in_cart: number; // 0 or 1
  notes: string;
  created_by?: string;
  updated_at: string;
  deleted: number;
}

export type SharePermission = 'read' | 'edit';
export type ShareStatus = 'pending' | 'approved' | 'declined';

export interface RestockShare {
  id: string;
  owner_username: string;
  owner_display_name: string;
  target_username: string;
  target_display_name: string;
  permission: SharePermission;
  status: ShareStatus;
  created_at: string;
  updated_at: string;
}
export interface DailyPrayerTimes {
  date: string; // YYYY-MM-DD
  Fajr: string; // HH:mm
  Sunrise: string; // HH:mm
  Dhuhr: string; // HH:mm
  Asr: string; // HH:mm
  Maghrib: string; // HH:mm
  Isha: string; // HH:mm
  source: 'aladhan-api' | 'local-adhan';
  synced_at: string;
}

export interface SyncChangesPayload {
  lastSyncedAt: string | null;
  changes: {
    user_settings: UserSettings[];
    prayer_logs: PrayerLog[];
    wishlist_items: WishlistItem[];
    income_sources: IncomeSource[];
    funding_allocations: FundingAllocation[];
    recurring_bills?: RecurringBill[];
    restock_items?: RestockItem[];
  };
}

export interface SyncResponse {
  serverTime: string;
  accepted: number;
  records: {
    user_settings: UserSettings[];
    prayer_logs: PrayerLog[];
    wishlist_items: WishlistItem[];
    income_sources: IncomeSource[];
    funding_allocations: FundingAllocation[];
    recurring_bills?: RecurringBill[];
    restock_items?: RestockItem[];
  };
}

export interface LocalAuthConfig {
  id: string; // 'local'
  pin_hash: string;
  salt: string;
  hint: string;
  auto_lock_minutes: number; // 0 = immediately when hidden, -1 = manual only
  enabled: number; // 0 or 1
  updated_at: string;
}

export type UserRole = 'admin' | 'user';

export interface AuthUser {
  username: string;
  displayName: string;
  role: UserRole;
  isEnvAdmin?: boolean;
}

export interface AuthStatus {
  hasEnvAdmin: boolean;
  hasClaimedAdmin: boolean;
  userCount: number;
}

export interface LocalAccount {
  username: string;
  display_name: string;
  role: UserRole;
  password_hash: string;
  salt: string;
  hint: string;
  auto_lock_minutes: number;
  enabled: number;
  is_active: number;
  updated_at: string;
}

export interface ManagedUser {
  username: string;
  display_name: string;
  role: UserRole;
  is_active: number;
  updated_at: string;
}



