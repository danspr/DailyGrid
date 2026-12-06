import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BellRing,
  Clock,
  LogOut,
  Receipt,
  RefreshCw,
  Settings as SettingsIcon,
  ShoppingBag,
  ShoppingCart,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  bulkUpsertRestockItems,
  DEFAULT_SETTINGS,
  deleteFundingAllocation,
  deleteIncomeSource,
  deletePrayerLogs,
  deleteRecurringBills,
  deleteRestockItems,
  deleteWishlistItem,
  getFundingAllocations,
  getIncomeSources,
  getLastSyncedAt,
  getLocalAccounts,
  getPendingSyncCount,
  getPrayerLogs,
  getRecurringBills,
  getRestockItems,
  getUserSettings,
  getWishlistItems,
  saveUserSettings,
  syncWithServer,
  upsertFundingAllocation,
  upsertIncomeSource,
  upsertPrayerLog,
  upsertRecurringBill,
  upsertRestockItem,
  upsertWishlistItem,
} from './db/localSqlite';
import {
  formatDateKey,
  getPrayerTimesForDate,
  parseTimeToMinutes,
} from './services/prayerTimes';
import {
  evaluateBillReminders,
  evaluatePrayerReminders,
  type InAppAlertEvent,
  type InAppBillAlertEvent,
} from './services/notifications';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { PrayerView } from './components/PrayerView';
import { WishlistView } from './components/WishlistView';
import { BillsView } from './components/BillsView';
import { RestockView } from './components/RestockView';
import { SettingsView } from './components/SettingsView';
import { UsersView } from './components/UsersView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { BrandLogo } from './components/BrandLogo';
import { LocalAuthGate } from './components/LocalAuthGate';
import { generateId } from './utils/currency';
import type {
  AuthUser,
  FundingAllocation,
  IncomeSource,
  LocalAccount,
  PrayerLog,
  PrayerName,
  RecurringBill,
  RestockItem,
  RestockShare,
  SharePermission,
  UserRole,
  UserSettings,
  WishlistItem,
} from './types/app';

type TabKey = 'prayers' | 'wishlist' | 'bills' | 'restock' | 'settings' | 'users';

export default function App() {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<TabKey>('prayers');
  const [ready, setReady] = useState(false);

  const [localAccounts, setLocalAccounts] = useState<LocalAccount[]>([]);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [currentAccount, setCurrentAccount] = useState<LocalAccount | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const hiddenAtRef = useRef<number | null>(null);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [prayerLogs, setPrayerLogs] = useState<PrayerLog[]>([]);
  const [wishlistItems, setWishlistItems] = useState<WishlistItem[]>([]);
  const [incomes, setIncomes] = useState<IncomeSource[]>([]);
  const [allocations, setAllocations] = useState<FundingAllocation[]>([]);
  const [bills, setBills] = useState<RecurringBill[]>([]);
  const [restockItems, setRestockItems] = useState<RestockItem[]>([]);
  const [outgoingShares, setOutgoingShares] = useState<RestockShare[]>([]);
  const [incomingShares, setIncomingShares] = useState<RestockShare[]>([]);

  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [activeAlert, setActiveAlert] = useState<InAppAlertEvent | null>(null);
  const [activeBillAlert, setActiveBillAlert] = useState<InAppBillAlertEvent | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((text: string) => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, kind: 'success' }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const resetTenantState = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    setPrayerLogs([]);
    setWishlistItems([]);
    setIncomes([]);
    setAllocations([]);
    setBills([]);
    setRestockItems([]);
    setOutgoingShares([]);
    setIncomingShares([]);
    setPendingSyncCount(0);
    setLastSyncedAt(null);
    setActiveAlert(null);
    setActiveBillAlert(null);
  }, []);

  const reloadFromLocalSqlite = useCallback(
    async (userIdOverride?: string | null, roleOverride?: UserRole) => {
      const targetUserId = userIdOverride !== undefined ? userIdOverride : currentUser?.username;
      const targetRole = roleOverride !== undefined ? roleOverride : currentUser?.role;
      const accounts = await getLocalAccounts();
      setLocalAccounts(accounts);

      if (!targetUserId || targetRole !== 'user') {
        resetTenantState();
        return;
      }

      const [s, logs, items, inc, allocs, recBills, restocks, pending, syncedAt] =
        await Promise.all([
          getUserSettings(targetUserId),
          getPrayerLogs(targetUserId),
          getWishlistItems(targetUserId),
          getIncomeSources(targetUserId),
          getFundingAllocations(targetUserId),
          getRecurringBills(targetUserId),
          getRestockItems(targetUserId),
          getPendingSyncCount(targetUserId),
          getLastSyncedAt(targetUserId),
        ]);
      setSettings(s);
      setPrayerLogs(logs);
      setWishlistItems(items);
      setIncomes(inc);
      setAllocations(allocs);
      setBills(recBills);
      setRestockItems(restocks);
      setPendingSyncCount(pending);
      setLastSyncedAt(syncedAt);
    },
    [currentUser?.username, currentUser?.role, resetTenantState]
  );

  const handleSignOut = useCallback(() => {
    setCurrentUser(null);
    setCurrentAccount(null);
    setAuthToken(null);
    resetTenantState();
  }, [resetTenantState]);

  const runSync = useCallback(
    async (notifyUser = false, tokenOverride?: string | null, userOverride?: AuthUser | null) => {
      const targetUser = userOverride !== undefined ? userOverride : currentUser;
      const token = tokenOverride !== undefined ? tokenOverride : authToken;
      if (
        !targetUser ||
        targetUser.role !== 'user' ||
        !token ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        return;
      }
      setSyncing(true);
      try {
        const result = await syncWithServer(targetUser.username, token);
        setPendingSyncCount(result.pendingCount);
        setLastSyncedAt(result.lastSyncedAt);
        if (result.ok) {
          await reloadFromLocalSqlite(targetUser.username, targetUser.role);
          if (notifyUser) showToast('Database synced with server');
        }
      } finally {
        setSyncing(false);
      }
    },
    [authToken, currentUser, reloadFromLocalSqlite, showToast]
  );

  const loadRestockShares = useCallback(
    async (tokenOverride?: string | null, userOverride?: AuthUser | null) => {
      const targetUser = userOverride !== undefined ? userOverride : currentUser;
      const token = tokenOverride !== undefined ? tokenOverride : authToken;
      if (
        !targetUser ||
        targetUser.role !== 'user' ||
        !token ||
        (typeof navigator !== 'undefined' && !navigator.onLine)
      ) {
        return;
      }
      try {
        const res = await fetch('/api/restock/shares', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          outgoing?: RestockShare[];
          incoming?: RestockShare[];
        };
        setOutgoingShares(Array.isArray(data.outgoing) ? data.outgoing : []);
        setIncomingShares(Array.isArray(data.incoming) ? data.incoming : []);
      } catch {
        // Ignore transient offline errors
      }
    },
    [authToken, currentUser]
  );

  // Initialize local SQLite immediately on mount
  useEffect(() => {
    let mounted = true;
    (async () => {
      await reloadFromLocalSqlite(null);
      if (mounted) setReady(true);
    })();
    return () => {
      mounted = false;
    };
  }, [reloadFromLocalSqlite]);

  // Auto-sync & load restock shares whenever online and authenticated as a regular user
  useEffect(() => {
    if (!isOnline || !ready || currentUser?.role !== 'user' || !authToken) return;
    runSync(false);
    loadRestockShares();
    const shareTimer = setInterval(() => {
      loadRestockShares();
    }, 30_000);
    return () => clearInterval(shareTimer);
  }, [isOnline, ready, currentUser, authToken, runSync, loadRestockShares]);

  // Scroll page to top whenever active menu changes
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab]);

  // Pull latest owner items & shares when entering Restock tab while online
  useEffect(() => {
    if (activeTab === 'restock' && isOnline && currentUser?.role === 'user' && authToken) {
      runSync(false);
      loadRestockShares();
    }
  }, [activeTab, isOnline, currentUser?.role, authToken, runSync, loadRestockShares]);

  // Auto-sign out when app returns from background after configured timeout
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (
          hiddenAt &&
          currentAccount &&
          currentAccount.enabled === 1 &&
          currentAccount.auto_lock_minutes >= 0 &&
          Date.now() - hiddenAt >= currentAccount.auto_lock_minutes * 60_000
        ) {
          handleSignOut();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [currentAccount, handleSignOut]);

  // Apply dark mode class cleanly on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (currentUser?.role === 'user' && settings.dark_mode === 1) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [currentUser?.role, settings.dark_mode]);

  // Periodic reminder evaluation every 20 seconds (for tenant user workspaces only)
  useEffect(() => {
    if (!ready || currentUser?.role !== 'user') return;
    let cancelled = false;

    const check = async () => {
      const now = new Date();
      const todayKey = formatDateKey(now);
      const times = await getPrayerTimesForDate(todayKey, settings);
      const todayLogs = prayerLogs.filter((l) => l.date === todayKey);
      const evt = await evaluatePrayerReminders(times, todayLogs, settings, now);
      if (!cancelled && evt) {
        setActiveAlert(evt);
      }

      const billEvt = await evaluateBillReminders(bills, settings.currency, settings, now);
      if (!cancelled && billEvt) {
        setActiveBillAlert(billEvt);
      }
    };

    check();
    const timer = setInterval(check, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [ready, currentUser?.role, settings, prayerLogs, bills]);

  const tenantUserId = currentUser?.role === 'user' ? currentUser.username : null;

  const handleUpdateSettings = async (patch: Partial<UserSettings>, toastLabel?: string) => {
    if (!tenantUserId) return;
    await saveUserSettings(tenantUserId, patch);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(toastLabel ?? 'Settings updated');
    if (isOnline) runSync(false);
  };

  const handleTogglePrayer = async (
    dateKey: string,
    prayerName: PrayerName,
    scheduledTime: string
  ) => {
    if (!tenantUserId) return;
    const id = `${dateKey}_${prayerName}`;
    const existing = prayerLogs.find((l) => l.id === id);
    const nextCompleted = existing?.completed === 1 ? 0 : 1;

    const now = new Date();
    const todayKey = formatDateKey(now);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const prayerMins = parseTimeToMinutes(scheduledTime);
    const onTime =
      nextCompleted === 1 && dateKey === todayKey && nowMins >= prayerMins && nowMins - prayerMins <= 60
        ? 1
        : existing?.on_time ?? 0;

    await upsertPrayerLog(tenantUserId, {
      id,
      date: dateKey,
      prayer_name: prayerName,
      completed: nextCompleted,
      completed_at: nextCompleted === 1 ? now.toISOString() : null,
      scheduled_time: scheduledTime,
      on_time: nextCompleted === 1 ? onTime : 0,
    });
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(
      nextCompleted === 1 ? `${prayerName} marked completed` : `${prayerName} marked pending`
    );
    if (isOnline) runSync(false);
  };

  const handleBulkCompletePrayers = async (
    dateKey: string,
    list: { prayerName: PrayerName; scheduledTime: string }[]
  ) => {
    if (!tenantUserId) return;
    const now = new Date();
    const todayKey = formatDateKey(now);
    const nowMins = now.getHours() * 60 + now.getMinutes();

    for (const item of list) {
      const prayerMins = parseTimeToMinutes(item.scheduledTime);
      const onTime =
        dateKey === todayKey && nowMins >= prayerMins && nowMins - prayerMins <= 60 ? 1 : 0;
      await upsertPrayerLog(tenantUserId, {
        id: `${dateKey}_${item.prayerName}`,
        date: dateKey,
        prayer_name: item.prayerName,
        completed: 1,
        completed_at: now.toISOString(),
        scheduled_time: item.scheduledTime,
        on_time: onTime,
      });
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${list.length} ${list.length === 1 ? 'prayer' : 'prayers'} marked completed`);
    if (isOnline) runSync(false);
  };

  const handleDeletePrayerLogs = async (ids: string[]) => {
    if (!tenantUserId) return;
    await deletePrayerLogs(tenantUserId, ids);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} prayer ${ids.length === 1 ? 'log' : 'logs'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleSaveWishlistItem = async (
    item: Omit<WishlistItem, 'updated_at' | 'deleted'>
  ) => {
    if (!tenantUserId) return;
    const isExisting = wishlistItems.some((w) => w.id === item.id);
    await upsertWishlistItem(tenantUserId, item);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(isExisting ? `Updated "${item.name}"` : `Added "${item.name}" to wishlist`);
    if (isOnline) runSync(false);
  };

  const handleBulkMarkBought = async (ids: string[]) => {
    if (!tenantUserId) return;
    const now = new Date().toISOString();
    for (const id of ids) {
      const existing = wishlistItems.find((w) => w.id === id);
      if (existing) {
        await upsertWishlistItem(tenantUserId, {
          ...existing,
          status: 'purchased',
          purchased_at: now,
        });
      }
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} ${ids.length === 1 ? 'item' : 'items'} marked as bought`);
    if (isOnline) runSync(false);
  };

  const handleDeleteWishlistItems = async (ids: string[]) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      await deleteWishlistItem(tenantUserId, id);
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} wishlist ${ids.length === 1 ? 'item' : 'items'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleSaveIncome = async (
    income: Omit<IncomeSource, 'updated_at' | 'deleted'>
  ) => {
    if (!tenantUserId) return;
    const isExisting = incomes.some((i) => i.id === income.id);
    await upsertIncomeSource(tenantUserId, income);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(isExisting ? `Updated "${income.title}"` : `Added "${income.title}"`);
    if (isOnline) runSync(false);
  };

  const handleBulkCreateIncomes = async (
    batch: Omit<IncomeSource, 'updated_at' | 'deleted'>[]
  ) => {
    if (!tenantUserId) return;
    for (const inc of batch) {
      await upsertIncomeSource(tenantUserId, inc);
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(
      batch.length === 1
        ? `Added "${batch[0].title}"`
        : `Added ${batch.length} monthly budget entries`
    );
    if (isOnline) runSync(false);
  };

  const handleBulkMarkIncomesReceived = async (ids: string[]) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      const existing = incomes.find((i) => i.id === id);
      if (existing) {
        await upsertIncomeSource(tenantUserId, { ...existing, is_received: 1 });
      }
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} budget ${ids.length === 1 ? 'entry' : 'entries'} marked received`);
    if (isOnline) runSync(false);
  };

  const handleDeleteIncomes = async (ids: string[]) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      await deleteIncomeSource(tenantUserId, id);
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} budget ${ids.length === 1 ? 'entry' : 'entries'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleSaveAllocation = async (
    alloc: Omit<FundingAllocation, 'updated_at' | 'deleted'>
  ) => {
    if (!tenantUserId) return;
    const isExisting = allocations.some((a) => a.id === alloc.id);
    await upsertFundingAllocation(tenantUserId, alloc);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(isExisting ? 'Installment updated' : 'Installment added to plan');
    if (isOnline) runSync(false);
  };

  const handleBulkSaveAllocations = async (
    batch: Omit<FundingAllocation, 'updated_at' | 'deleted'>[]
  ) => {
    if (!tenantUserId) return;
    for (const alloc of batch) {
      await upsertFundingAllocation(tenantUserId, alloc);
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`Auto-planned ${batch.length} ${batch.length === 1 ? 'installment' : 'installments'}`);
    if (isOnline) runSync(false);
  };

  const handleBulkCollectAllocations = async (ids: string[]) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      const existing = allocations.find((a) => a.id === id);
      if (existing) {
        await upsertFundingAllocation(tenantUserId, { ...existing, is_collected: 1 });
      }
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} ${ids.length === 1 ? 'installment' : 'installments'} marked collected`);
    if (isOnline) runSync(false);
  };

  const handleDeleteAllocations = async (ids: string[]) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      await deleteFundingAllocation(tenantUserId, id);
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} ${ids.length === 1 ? 'installment' : 'installments'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleSaveBill = async (bill: Omit<RecurringBill, 'updated_at' | 'deleted'>) => {
    if (!tenantUserId) return;
    const isExisting = bills.some((b) => b.id === bill.id);
    await upsertRecurringBill(tenantUserId, bill);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(isExisting ? `Updated "${bill.title}"` : `Added bill "${bill.title}"`);
    if (isOnline) runSync(false);
  };

  const handleBulkMarkBillsPaid = async (ids: string[], monthKey: string) => {
    if (!tenantUserId) return;
    for (const id of ids) {
      const existing = bills.find((b) => b.id === id);
      if (existing) {
        await upsertRecurringBill(tenantUserId, {
          ...existing,
          last_paid_month: monthKey,
        });
      }
    }
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(
      ids.length === 1
        ? 'Bill marked paid for this month'
        : `${ids.length} bills marked paid`
    );
    if (isOnline) runSync(false);
  };

  const handleDeleteBills = async (ids: string[]) => {
    if (!tenantUserId) return;
    await deleteRecurringBills(tenantUserId, ids);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} recurring ${ids.length === 1 ? 'bill' : 'bills'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleSaveRestockItem = async (
    item: Omit<RestockItem, 'updated_at' | 'deleted'>
  ) => {
    if (!tenantUserId) return;
    const isExisting = restockItems.some((r) => r.id === item.id);
    await upsertRestockItem(tenantUserId, item);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    if (!isExisting) {
      showToast(`Added "${item.name}" to restock list`);
    }
    if (isOnline) runSync(false);
  };

  const handleBulkSaveRestockItems = async (
    batch: Omit<RestockItem, 'updated_at' | 'deleted'>[],
    toastLabel: string
  ) => {
    if (!tenantUserId) return;
    await bulkUpsertRestockItems(tenantUserId, batch);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(toastLabel);
    if (isOnline) runSync(false);
  };

  const handleDeleteRestockItems = async (ids: string[]) => {
    if (!tenantUserId) return;
    await deleteRestockItems(tenantUserId, ids);
    await reloadFromLocalSqlite(tenantUserId, 'user');
    showToast(`${ids.length} household ${ids.length === 1 ? 'item' : 'items'} deleted`);
    if (isOnline) runSync(false);
  };

  const handleCreateRestockShare = async (
    targetUsername: string,
    permission: SharePermission
  ) => {
    if (!authToken) throw new Error('Online sign-in is required to share lists');
    const res = await fetch('/api/restock/shares', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ targetUsername, permission }),
    });
    const data = (await res.json()) as { share?: RestockShare; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to share restock list');
    }
    await loadRestockShares();
    showToast(
      `Shared restock list with @${data.share?.target_username ?? targetUsername.trim().toLowerCase()}`
    );
  };

  const handleUpdateRestockSharePermission = async (
    shareId: string,
    permission: SharePermission
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/restock/shares/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ permission }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      showToast(data.error || 'Failed to update access');
      return;
    }
    await loadRestockShares();
    showToast(
      permission === 'edit' ? 'Updated access to Editable' : 'Updated access to Read-only'
    );
  };

  const handleRespondRestockShare = async (
    shareId: string,
    status: 'approved' | 'declined',
    ownerUsername: string
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/restock/shares/${encodeURIComponent(shareId)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ status }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      showToast(data.error || 'Failed to update share invite');
      return;
    }
    await loadRestockShares();
    showToast(
      status === 'approved'
        ? `Approved @${ownerUsername}'s shared restock list`
        : `Declined @${ownerUsername}'s share invite`
    );
  };

  const handleRevokeRestockShare = async (shareId: string, label: string) => {
    if (!authToken) return;
    const res = await fetch(`/api/restock/shares/${encodeURIComponent(shareId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) {
      showToast('Failed to remove share');
      return;
    }
    await loadRestockShares();
    showToast(`Removed share with ${label}`);
  };

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1115] flex flex-col items-center justify-center gap-3 text-slate-500">
        <BrandLogo size="lg" />
        <div className="text-sm">Loading DailyGrid…</div>
      </div>
    );
  }

  if (!currentUser || !currentAccount) {
    return (
      <LocalAuthGate
        localAccounts={localAccounts}
        isOnline={isOnline}
        onAuthenticated={async ({ user, token, account }) => {
          setCurrentUser(user);
          setCurrentAccount(account);
          setAuthToken(token);
          if (user.role === 'admin') {
            setActiveTab('users');
            await reloadFromLocalSqlite(null, 'admin');
          } else {
            setActiveTab('prayers');
            await reloadFromLocalSqlite(user.username, 'user');
            if (token) {
              runSync(false, token, user);
              loadRestockShares(token, user);
            }
          }
        }}
      />
    );
  }

  const isAdmin = currentUser.role === 'admin';
  const navItems: {
    key: TabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = isAdmin
    ? [{ key: 'users', label: 'Users', icon: Users }]
    : [
        { key: 'prayers', label: 'Prayers', icon: Clock },
        { key: 'wishlist', label: 'Wishlist', icon: ShoppingBag },
        { key: 'bills', label: 'Bills', icon: Receipt },
        { key: 'restock', label: 'Restock', icon: ShoppingCart },
        { key: 'settings', label: 'Settings', icon: SettingsIcon },
      ];

  const defaultTab: TabKey = isAdmin ? 'users' : 'prayers';

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1115] text-slate-900 dark:text-slate-100 pb-24 md:pb-10">
      {/* Desktop Left Sidebar Navigation (Web Mode) */}
      <aside
        aria-label="Sidebar navigation"
        className="hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 md:w-64 z-30 bg-white dark:bg-[#0F171D] border-r border-slate-200 dark:border-slate-800 px-4 py-6 justify-between"
      >
        <div className="space-y-8">
          <div className="px-2">
            <button
              type="button"
              onClick={() => setActiveTab(defaultTab)}
              className="flex items-center gap-3 text-left"
            >
              <span className="p-0.5 rounded-2xl bg-violet-50 dark:bg-violet-950/60 ring-1 ring-violet-200 dark:ring-violet-800/80 shadow-xs">
                <BrandLogo size="md" />
              </span>
              <div className="leading-tight">
                <span className="block font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  DailyGrid
                </span>
                <span className="block text-[11px] font-medium text-violet-700 dark:text-violet-400">
                  {isAdmin ? 'Admin Console' : `@${currentUser.username}`}
                </span>
              </div>
            </button>
          </div>

          <nav className="space-y-1.5" aria-label="Primary">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-violet-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2.5 pt-6 border-t border-slate-100 dark:border-slate-800">
          <PWAInstallButton />

          {!isAdmin && (
            <button
              type="button"
              onClick={() => runSync(true)}
              disabled={!isOnline || syncing || !authToken}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 disabled:opacity-50"
            >
              <span className="flex items-center gap-2">
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing
                  ? 'Syncing…'
                  : pendingSyncCount > 0
                  ? `Sync (${pendingSyncCount} pending)`
                  : !authToken
                  ? 'Local Mode'
                  : isOnline
                  ? 'SQLite Synced'
                  : 'Offline Mode'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSignOut}
            className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 truncate">
              <LogOut className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
              <span className="truncate">Sign Out</span>
            </span>
            <span className="font-mono text-[11px] text-slate-400 truncate">
              @{currentUser.username}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile & Compact Top Bar (< md) */}
      <header className="md:hidden sticky top-0 z-30 bg-white/95 dark:bg-[#0B1115]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="px-4 h-[54px] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveTab(defaultTab)}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
          >
            <span className="p-0.5 rounded-xl bg-violet-50 dark:bg-violet-950/60 ring-1 ring-violet-200 dark:ring-violet-800/80 shadow-xs">
              <BrandLogo size="sm" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
              DailyGrid
            </span>
            {isAdmin && (
              <span className="text-[11px] font-semibold text-violet-700 dark:text-violet-400">
                Admin
              </span>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton />
            {!isAdmin && pendingSyncCount > 0 && authToken && (
              <button
                type="button"
                onClick={() => runSync(true)}
                disabled={!isOnline || syncing}
                aria-label="Sync pending offline changes"
                className="min-h-[36px] px-2.5 py-1 rounded-xl bg-slate-900 dark:bg-slate-100 text-xs font-medium text-white dark:text-slate-900 flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing…' : `Sync (${pendingSyncCount})`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out of DailyGrid"
              title="Sign Out"
              className="min-h-[36px] min-w-[36px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
            >
              <LogOut className="w-4 h-4 text-violet-700 dark:text-violet-400" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <div className="md:pl-64">
        <main className="max-w-5xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 sm:pt-8">
          {!isAdmin && activeBillAlert && activeTab !== 'bills' && (
            <div className="mb-4 rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <BellRing className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activeBillAlert.title}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {activeBillAlert.message}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={async () => {
                    await handleBulkMarkBillsPaid([activeBillAlert.billId], activeBillAlert.monthKey);
                    setActiveBillAlert(null);
                  }}
                  className="min-h-[34px] px-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
                >
                  Mark Paid
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('bills')}
                  className="min-h-[34px] px-2.5 rounded-xl border border-violet-200 dark:border-violet-800 text-xs font-medium text-violet-700 dark:text-violet-300"
                >
                  View Bills
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBillAlert(null)}
                  className="min-h-[34px] px-2.5 rounded-xl text-xs font-medium text-slate-500"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {!isAdmin &&
            activeTab !== 'restock' &&
            incomingShares
              .filter((s) => s.status === 'pending')
              .map((share) => (
                <div
                  key={share.id}
                  className="mb-4 rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <BellRing className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Restock List Share Request from @{share.owner_username}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        {share.owner_display_name} wants to share their household restock list (
                        {share.permission === 'edit' ? 'Editable — add & update' : 'Read-only'})
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() =>
                        handleRespondRestockShare(share.id, 'approved', share.owner_username)
                      }
                      className="min-h-[34px] px-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleRespondRestockShare(share.id, 'declined', share.owner_username)
                      }
                      className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}

          {isAdmin ? (
            <UsersView
              localAccounts={localAccounts}
              authToken={authToken}
              isOnline={isOnline}
              onRefreshAccounts={() => reloadFromLocalSqlite(null, 'admin')}
              onNotify={showToast}
            />
          ) : (
            <>
              {activeTab === 'prayers' && (
                <PrayerView
                  settings={settings}
                  logs={prayerLogs}
                  activeAlert={activeAlert}
                  onDismissAlert={() => setActiveAlert(null)}
                  onTogglePrayer={handleTogglePrayer}
                  onBulkCompletePrayers={handleBulkCompletePrayers}
                  onDeletePrayerLogs={handleDeletePrayerLogs}
                  onUpdateSettings={handleUpdateSettings}
                  onOpenSettings={() => setActiveTab('settings')}
                />
              )}

              {activeTab === 'wishlist' && (
                <WishlistView
                  currency={settings.currency}
                  items={wishlistItems}
                  incomes={incomes}
                  allocations={allocations}
                  bills={bills}
                  onSaveItem={handleSaveWishlistItem}
                  onBulkMarkBought={handleBulkMarkBought}
                  onDeleteItems={handleDeleteWishlistItems}
                  onSaveAllocation={handleSaveAllocation}
                  onBulkSaveAllocations={handleBulkSaveAllocations}
                  onBulkCollectAllocations={handleBulkCollectAllocations}
                  onDeleteAllocations={handleDeleteAllocations}
                  onSaveIncome={handleSaveIncome}
                  onBulkCreateIncomes={handleBulkCreateIncomes}
                  onBulkMarkIncomesReceived={handleBulkMarkIncomesReceived}
                  onDeleteIncomes={handleDeleteIncomes}
                />
              )}

              {activeTab === 'bills' && (
                <BillsView
                  currency={settings.currency}
                  bills={bills}
                  activeBillAlert={activeBillAlert}
                  onDismissBillAlert={() => setActiveBillAlert(null)}
                  onSaveBill={handleSaveBill}
                  onBulkMarkPaid={handleBulkMarkBillsPaid}
                  onDeleteBills={handleDeleteBills}
                />
              )}

              {activeTab === 'restock' && (
                <RestockView
                  currency={settings.currency}
                  items={restockItems}
                  currentUsername={currentUser.username}
                  isOnline={isOnline}
                  authToken={authToken}
                  outgoingShares={outgoingShares}
                  approvedIncomingShares={incomingShares.filter((s) => s.status === 'approved')}
                  pendingIncomingShares={incomingShares.filter((s) => s.status === 'pending')}
                  onSaveItem={handleSaveRestockItem}
                  onBulkSaveItems={handleBulkSaveRestockItems}
                  onDeleteItems={handleDeleteRestockItems}
                  onRefreshShares={() => loadRestockShares()}
                  onCreateShare={handleCreateRestockShare}
                  onUpdateSharePermission={handleUpdateRestockSharePermission}
                  onRespondShare={handleRespondRestockShare}
                  onRevokeShare={handleRevokeRestockShare}
                  onSyncMyList={() => runSync(false)}
                  onNotify={showToast}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  settings={settings}
                  currentUser={currentUser}
                  currentAccount={currentAccount}
                  authToken={authToken}
                  isOnline={isOnline}
                  pendingSyncCount={pendingSyncCount}
                  lastSyncedAt={lastSyncedAt}
                  syncing={syncing}
                  onUpdateSettings={handleUpdateSettings}
                  onAccountUpdated={(updated) => {
                    setCurrentAccount(updated);
                    setLocalAccounts((prev) =>
                      prev.map((a) => (a.username === updated.username ? updated : a))
                    );
                  }}
                  onSignOut={handleSignOut}
                  onNotify={showToast}
                  onManualSync={() => runSync(true)}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Offline Connectivity Banner */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-6 left-4 md:left-[17rem] z-40 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>
            Offline Mode · Saving locally to SQLite
            {!isAdmin && pendingSyncCount > 0 ? ` (${pendingSyncCount} queued)` : ''}
          </span>
        </div>
      )}

      {/* Action Confirmation Toasts */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {/* Mobile Bottom Tab Bar (Thumb Zone) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#0B1115]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className={`grid ${navItems.length === 1 ? 'grid-cols-1' : 'grid-cols-5'} h-16 items-center`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActiveTab(item.key)}
                className={`min-h-[48px] flex flex-col items-center justify-center transition-colors ${
                  active
                    ? 'text-violet-700 dark:text-violet-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-medium tracking-tight mt-1">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
