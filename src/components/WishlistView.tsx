import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Plus,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type {
  FundingAllocation,
  IncomeSource,
  RecurringBill,
  WishlistItem,
  WishlistPriority,
} from '../types/app';
import { formatMoney, generateId } from '../utils/currency';
import { computeDiscretionaryBudget } from '../utils/budget';
import { formatDateKey } from '../services/prayerTimes';
import { FormattedNumberInput } from './FormattedNumberInput';
import { ConfirmDialog } from './ConfirmDialog';
import { IncomeSourcesView } from './IncomeSourcesView';
import { useBodyScrollLock } from '../utils/scrollLock';

interface WishlistViewProps {
  currency: string;
  items: WishlistItem[];
  incomes: IncomeSource[];
  allocations: FundingAllocation[];
  bills: RecurringBill[];
  onSaveItem: (item: Omit<WishlistItem, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkMarkBought: (ids: string[]) => Promise<void>;
  onDeleteItems: (ids: string[]) => Promise<void>;
  onSaveAllocation: (alloc: Omit<FundingAllocation, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkSaveAllocations: (allocs: Omit<FundingAllocation, 'updated_at' | 'deleted'>[]) => Promise<void>;
  onBulkCollectAllocations: (ids: string[]) => Promise<void>;
  onDeleteAllocations: (ids: string[]) => Promise<void>;
  onSaveIncome: (income: Omit<IncomeSource, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkCreateIncomes: (incomes: Omit<IncomeSource, 'updated_at' | 'deleted'>[]) => Promise<void>;
  onBulkMarkIncomesReceived: (ids: string[]) => Promise<void>;
  onDeleteIncomes: (ids: string[]) => Promise<void>;
}

export const WishlistView: React.FC<WishlistViewProps> = ({
  currency,
  items,
  incomes,
  allocations,
  bills,
  onSaveItem,
  onBulkMarkBought,
  onDeleteItems,
  onSaveAllocation,
  onBulkSaveAllocations,
  onBulkCollectAllocations,
  onDeleteAllocations,
  onSaveIncome,
  onBulkCreateIncomes,
  onBulkMarkIncomesReceived,
  onDeleteIncomes,
}) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'ready' | 'purchased'>('all');
  const [showItemSheet, setShowItemSheet] = useState(false);
  const [editingItem, setEditingItem] = useState<WishlistItem | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [showBudgetPopup, setShowBudgetPopup] = useState(false);
  useBodyScrollLock(showBudgetPopup);
  useBodyScrollLock(showItemSheet);
  useBodyScrollLock(Boolean(selectedItemId));

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedWishIds, setSelectedWishIds] = useState<Set<string>>(new Set());

  const [allocBulkMode, setAllocBulkMode] = useState(false);
  const [selectedAllocIds, setSelectedAllocIds] = useState<Set<string>>(new Set());

  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    kind: 'wishlist' | 'allocation';
    ids: string[];
    title: string;
    message: string;
  }>({ open: false, kind: 'wishlist', ids: [], title: '', message: '' });

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Tech & Gear');
  const [targetPrice, setTargetPrice] = useState('');
  const [priority, setPriority] = useState<WishlistPriority>('medium');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');

  const [allocIncomeId, setAllocIncomeId] = useState('');
  const [allocAmount, setAllocAmount] = useState('');
  const [allocDate, setAllocDate] = useState('');
  const [allocNote, setAllocNote] = useState('');

  const incomeMap = useMemo(() => {
    const m = new Map<string, IncomeSource>();
    for (const inc of incomes) m.set(inc.id, inc);
    return m;
  }, [incomes]);

  const budgetProjection = useMemo(
    () => computeDiscretionaryBudget(incomes, allocations, bills),
    [incomes, allocations, bills]
  );

  const incomeRemainingMap = useMemo(() => {
    const rem = new Map<string, number>();
    for (const inc of incomes) {
      rem.set(
        inc.id,
        budgetProjection.perIncome.get(inc.id)?.discretionaryRemaining ?? inc.amount
      );
    }
    return rem;
  }, [incomes, budgetProjection]);

  const enrichedItems = useMemo(() => {
    return items.map((item) => {
      const itemAllocs = allocations
        .filter((a) => a.wishlist_item_id === item.id)
        .sort((a, b) => a.installment_date.localeCompare(b.installment_date));

      const collectedAmount = itemAllocs
        .filter((a) => {
          const inc = incomeMap.get(a.income_source_id);
          return a.is_collected === 1 || inc?.is_received === 1;
        })
        .reduce((s, a) => s + a.allocated_amount, 0);

      const totalAllocated = itemAllocs.reduce((s, a) => s + a.allocated_amount, 0);
      const remainingToPlan = Math.max(0, item.target_price - totalAllocated);

      let running = 0;
      let projectedReadyDate: string | null = null;
      for (const a of itemAllocs) {
        running += a.allocated_amount;
        if (running >= item.target_price && item.target_price > 0) {
          projectedReadyDate = a.installment_date;
          break;
        }
      }

      const isFundedReady = collectedAmount >= item.target_price && item.target_price > 0;
      const computedStatus =
        item.status === 'purchased'
          ? 'purchased'
          : isFundedReady
          ? 'ready'
          : totalAllocated > 0
          ? 'saving'
          : 'planning';

      return {
        item,
        itemAllocs,
        collectedAmount,
        totalAllocated,
        remainingToPlan,
        projectedReadyDate,
        computedStatus,
      };
    });
  }, [items, allocations, incomeMap]);

  const filteredItems = useMemo(() => {
    return enrichedItems.filter((entry) => {
      if (filter === 'all') return true;
      if (filter === 'active') return entry.computedStatus === 'planning' || entry.computedStatus === 'saving';
      if (filter === 'ready') return entry.computedStatus === 'ready';
      return entry.computedStatus === 'purchased';
    });
  }, [enrichedItems, filter]);

  const totals = useMemo(() => {
    const active = enrichedItems.filter((e) => e.computedStatus !== 'purchased');
    const plannedTotal = active.reduce((s, e) => s + e.item.target_price, 0);
    const collectedTotal = active.reduce((s, e) => s + Math.min(e.collectedAmount, e.item.target_price), 0);
    const scheduledTotal = active.reduce(
      (s, e) => s + Math.max(0, Math.min(e.totalAllocated, e.item.target_price) - e.collectedAmount),
      0
    );
    const readyCount = active.filter((e) => e.computedStatus === 'ready').length;
    return { plannedTotal, collectedTotal, scheduledTotal, readyCount };
  }, [enrichedItems]);

  const selectedEntry = useMemo(
    () => enrichedItems.find((e) => e.item.id === selectedItemId) ?? null,
    [enrichedItems, selectedItemId]
  );

  const openNewItemSheet = () => {
    setEditingItem(null);
    setName('');
    setCategory('Tech & Gear');
    setTargetPrice('');
    setPriority('medium');
    setTargetDate('');
    setNotes('');
    setShowItemSheet(true);
  };

  const openEditItemSheet = (item: WishlistItem) => {
    setEditingItem(item);
    setName(item.name);
    setCategory(item.category);
    setTargetPrice(String(item.target_price));
    setPriority(item.priority);
    setTargetDate(item.target_date ?? '');
    setNotes(item.notes);
    setShowItemSheet(true);
  };

  const handleSaveItemForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(targetPrice);
    if (!name.trim() || !Number.isFinite(price) || price <= 0) return;

    await onSaveItem({
      id: editingItem?.id ?? generateId('wish'),
      name: name.trim(),
      category: category.trim() || 'Personal',
      target_price: price,
      priority,
      target_date: targetDate || null,
      notes: notes.trim(),
      status: editingItem?.status ?? 'planning',
      purchased_at: editingItem?.purchased_at ?? null,
    });
    setShowItemSheet(false);
  };

  const handleOpenPlanner = (itemId: string) => {
    setSelectedItemId(itemId);
    setAllocBulkMode(false);
    setSelectedAllocIds(new Set());
    const firstAvail = incomes.find((inc) => (incomeRemainingMap.get(inc.id) ?? 0) > 0) ?? incomes[0];
    if (firstAvail) {
      setAllocIncomeId(firstAvail.id);
      setAllocDate(firstAvail.expected_date);
      const entry = enrichedItems.find((e) => e.item.id === itemId);
      const avail = incomeRemainingMap.get(firstAvail.id) ?? 0;
      const suggested = entry ? Math.min(entry.remainingToPlan, avail) : avail;
      setAllocAmount(suggested > 0 ? String(Number(suggested.toFixed(2))) : '');
    } else {
      setAllocIncomeId('');
      setAllocDate(formatDateKey(new Date()));
      setAllocAmount('');
    }
    setAllocNote('');
  };

  const handleIncomeSelectChange = (incId: string) => {
    setAllocIncomeId(incId);
    const inc = incomeMap.get(incId);
    if (inc) {
      setAllocDate(inc.expected_date);
      if (selectedEntry) {
        const avail = incomeRemainingMap.get(inc.id) ?? 0;
        const suggested = Math.min(selectedEntry.remainingToPlan, avail);
        setAllocAmount(suggested > 0 ? String(Number(suggested.toFixed(2))) : '');
      }
    }
  };

  const handleAddAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEntry || !allocIncomeId) return;
    const amt = Number(allocAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const inc = incomeMap.get(allocIncomeId);

    await onSaveAllocation({
      id: generateId('alloc'),
      wishlist_item_id: selectedEntry.item.id,
      income_source_id: allocIncomeId,
      allocated_amount: amt,
      installment_date: allocDate || inc?.expected_date || formatDateKey(new Date()),
      is_collected: inc?.is_received ? 1 : 0,
      note: allocNote.trim() || (inc ? `From ${inc.title}` : 'Installment'),
    });

    setAllocAmount('');
    setAllocNote('');
  };

  const handleAutoDistribute = async () => {
    if (!selectedEntry) return;
    let remainingNeeded = selectedEntry.remainingToPlan;
    if (remainingNeeded <= 0) return;

    const batch: Omit<FundingAllocation, 'updated_at' | 'deleted'>[] = [];
    const sortedIncomes = [...incomes].sort((a, b) => a.expected_date.localeCompare(b.expected_date));
    for (const inc of sortedIncomes) {
      if (remainingNeeded <= 0) break;
      const avail = incomeRemainingMap.get(inc.id) ?? 0;
      if (avail <= 0) continue;
      const take = Number(Math.min(remainingNeeded, avail).toFixed(2));
      if (take <= 0) continue;

      batch.push({
        id: generateId('alloc'),
        wishlist_item_id: selectedEntry.item.id,
        income_source_id: inc.id,
        allocated_amount: take,
        installment_date: inc.expected_date,
        is_collected: inc.is_received ? 1 : 0,
        note: `Auto-planned from ${inc.title}`,
      });
      remainingNeeded = Number((remainingNeeded - take).toFixed(2));
    }

    if (batch.length > 0) {
      await onBulkSaveAllocations(batch);
    }
  };

  const toggleWishSelected = (id: string) => {
    setSelectedWishIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllocSelected = (id: string) => {
    setSelectedAllocIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Compact Header + Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Purchase Whitelist
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Schedule installments from your salary &amp; bonus dates
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowBudgetPopup(true)}
            className="min-h-[42px] px-3 sm:px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131C22] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Wallet className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
            <span>Budget ({incomes.length})</span>
          </button>

          <button
            type="button"
            onClick={openNewItemSheet}
            className="min-h-[42px] px-3 sm:px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Item</span>
          </button>
        </div>
      </div>

      {/* Compact Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Active Wishlist</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1 truncate">
            {formatMoney(totals.plannedTotal, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Collected</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-violet-700 dark:text-violet-400 mt-1 truncate">
            {formatMoney(totals.collectedTotal, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Scheduled</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-1 truncate">
            {formatMoney(totals.scheduledTotal, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Ready to Buy</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {totals.readyCount} {totals.readyCount === 1 ? 'item' : 'items'}
          </div>
        </div>
      </div>

      {/* Realistic Discretionary Funds After Recurring Bills */}
      {(budgetProjection.monthlyBillsTotal > 0 || incomes.length > 0) && (
        <div className="rounded-2xl bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            <span>
              Discretionary free:{' '}
              <span className="font-mono font-semibold tabular-nums text-violet-700 dark:text-violet-400">
                {formatMoney(budgetProjection.totalDiscretionaryFree, currency)}
              </span>
            </span>
            {budgetProjection.monthlyBillsTotal > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Bills auto-deducted: {formatMoney(budgetProjection.monthlyBillsTotal, currency)}/mo
                </span>
              </>
            )}
          </div>
          {budgetProjection.totalOverCommitted > 0 && (
            <span className="font-mono font-medium tabular-nums text-rose-600 dark:text-rose-400">
              Over-allocated by {formatMoney(budgetProjection.totalOverCommitted, currency)}
            </span>
          )}
        </div>
      )}

      {/* Filter Bar + Bulk Selection */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl overflow-x-auto max-w-full">
          {(
            [
              ['all', 'All'],
              ['active', 'Saving'],
              ['ready', 'Ready'],
              ['purchased', 'Bought'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] px-3 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                filter === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredItems.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {bulkMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedWishIds.size === filteredItems.length) {
                      setSelectedWishIds(new Set());
                    } else {
                      setSelectedWishIds(new Set(filteredItems.map((e) => e.item.id)));
                    }
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {selectedWishIds.size === filteredItems.length ? 'None' : 'All'}
                </button>
                {selectedWishIds.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        await onBulkMarkBought(Array.from(selectedWishIds));
                        setSelectedWishIds(new Set());
                        setBulkMode(false);
                      }}
                      className="min-h-[36px] px-2.5 rounded-xl bg-violet-700 text-white text-xs font-medium"
                    >
                      Bought ({selectedWishIds.size})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          kind: 'wishlist',
                          ids: Array.from(selectedWishIds),
                          title: 'Delete Wishlist Items',
                          message: `Delete ${selectedWishIds.size} selected wishlist ${
                            selectedWishIds.size === 1 ? 'item' : 'items'
                          } and their scheduled installments?`,
                        })
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-rose-600 text-white text-xs font-medium"
                    >
                      Delete ({selectedWishIds.size})
                    </button>
                  </>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setBulkMode((v) => !v);
                setSelectedWishIds(new Set());
              }}
              className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {bulkMode ? 'Cancel' : 'Select'}
            </button>
          </div>
        )}
      </div>

      {/* Empty State */}
      {filteredItems.length === 0 ? (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-6 sm:p-10 text-center">
          <ShoppingBag className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 mt-3">
            No items in this view
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Add an item you want to buy, then plan installments from your salary and bonus dates.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={openNewItemSheet}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Add First Item
            </button>
            <button
              type="button"
              onClick={() => setShowBudgetPopup(true)}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
            >
              <Wallet className="w-4 h-4" />
              Budget Allocation
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-5">
          {filteredItems.map(
            ({
              item,
              itemAllocs,
              collectedAmount,
              totalAllocated,
              remainingToPlan,
              projectedReadyDate,
              computedStatus,
            }) => {
              const collectedPct = Math.min(100, (collectedAmount / item.target_price) * 100);
              const allocatedPct = Math.min(100, (totalAllocated / item.target_price) * 100);
              const isSelected = selectedWishIds.has(item.id);

              return (
                <div
                  key={item.id}
                  className={`bg-white dark:bg-[#131C22] border rounded-2xl p-3.5 sm:p-5 flex flex-col justify-between gap-3 transition-colors ${
                    isSelected
                      ? 'border-violet-600 dark:border-violet-400'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {bulkMode && (
                          <button
                            type="button"
                            onClick={() => toggleWishSelected(item.id)}
                            aria-label={`Select ${item.name}`}
                            className="min-h-[28px] min-w-[28px] flex items-center justify-center shrink-0 text-violet-700 dark:text-violet-400 mt-0.5"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-5 h-5" />
                            ) : (
                              <Square className="w-5 h-5 text-slate-400" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </h3>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            <span>{item.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{item.priority}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-medium capitalize ${
                                computedStatus === 'purchased'
                                  ? 'text-slate-600 dark:text-slate-300'
                                  : computedStatus === 'ready'
                                  ? 'text-violet-700 dark:text-violet-400'
                                  : computedStatus === 'saving'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {computedStatus === 'ready' ? 'Ready' : computedStatus}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {formatMoney(item.target_price, currency)}
                        </div>
                        {projectedReadyDate && computedStatus !== 'purchased' && (
                          <div className="text-[11px] font-mono tabular-nums text-violet-700 dark:text-violet-400">
                            Ready {projectedReadyDate}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Progress bar */}
                    <div className="mt-3 space-y-1.5">
                      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-amber-400/75 dark:bg-amber-500/50 transition-all duration-300"
                          style={{ width: `${allocatedPct}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-violet-700 dark:bg-violet-500 transition-all duration-300"
                          style={{ width: `${collectedPct}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>In hand: {formatMoney(collectedAmount, currency)}</span>
                        <span>
                          Plan: {formatMoney(totalAllocated, currency)} ({itemAllocs.length})
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenPlanner(item.id)}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
                      >
                        {remainingToPlan > 0 ? 'Plan' : 'Schedule'}
                      </button>

                      {item.status !== 'purchased' ? (
                        <button
                          type="button"
                          onClick={() =>
                            onSaveItem({
                              ...item,
                              status: 'purchased',
                              purchased_at: new Date().toISOString(),
                            })
                          }
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
                          Bought
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onSaveItem({
                              ...item,
                              status: 'saving',
                              purchased_at: null,
                            })
                          }
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          Reopen
                        </button>
                      )}
                    </div>

                    {!bulkMode && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => openEditItemSheet(item)}
                          className="min-h-[38px] px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              kind: 'wishlist',
                              ids: [item.id],
                              title: 'Delete Wishlist Item',
                              message: `Delete "${item.name}"? This will also remove any scheduled installments for this item.`,
                            })
                          }
                          aria-label={`Delete ${item.name}`}
                          className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            }
          )}
        </div>
      )}

      {/* Fullscreen Budget Allocation Popup */}
      {showBudgetPopup && (
        <div
          className="fixed inset-0 z-50 bg-[#F8F9FA] dark:bg-[#0B1115] overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label="Budget Allocation"
        >
          <div className="sticky top-0 z-10 bg-white/95 dark:bg-[#0B1115]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 h-13 flex items-center justify-between">
            <span className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
              Budget Allocation
            </span>
            <button
              type="button"
              onClick={() => setShowBudgetPopup(false)}
              className="min-h-[38px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-8">
            <IncomeSourcesView
              currency={currency}
              incomes={incomes}
              allocations={allocations}
              bills={bills}
              wishlistItems={items}
              onSaveIncome={onSaveIncome}
              onBulkCreateIncomes={onBulkCreateIncomes}
              onBulkMarkReceived={onBulkMarkIncomesReceived}
              onDeleteIncomes={onDeleteIncomes}
            />
          </div>
        </div>
      )}

      {/* Add / Edit Wishlist Item Popup (Full-screen on Mobile) */}
      {showItemSheet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={editingItem ? 'Edit Wishlist Item' : 'Add Wishlist Item'}
        >
          <div className="w-full h-full sm:h-auto sm:max-w-lg bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editingItem ? 'Edit Wishlist Item' : 'Add Wishlist Item'}
              </h2>
              <button
                type="button"
                onClick={() => setShowItemSheet(false)}
                aria-label="Close"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveItemForm} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Item Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Desk Chair, Laptop"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Price ({currency})
                  </label>
                  <FormattedNumberInput
                    required
                    value={targetPrice}
                    onChange={setTargetPrice}
                    placeholder="1,500"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="Tech & Gear">Tech &amp; Gear</option>
                    <option value="Home & Living">Home &amp; Living</option>
                    <option value="Islamic Books & Ibadah">Islamic Books</option>
                    <option value="Travel & Umrah">Travel &amp; Umrah</option>
                    <option value="Health & Fitness">Health</option>
                    <option value="Personal">Personal</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Priority
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as WishlistPriority)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowItemSheet(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors"
                >
                  {editingItem ? 'Save Changes' : 'Add Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Installment & Funding Planner Popup (Full-screen on Mobile) */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={`Plan ${selectedEntry.item.name}`}
        >
          <div className="w-full h-full sm:h-auto sm:max-w-2xl bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <div className="min-w-0">
                <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                  Plan · {selectedEntry.item.name}
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                  Price: {formatMoney(selectedEntry.item.target_price, currency)} · Left:{' '}
                  {formatMoney(selectedEntry.remainingToPlan, currency)}
                  {selectedEntry.projectedReadyDate
                    ? ` · Ready ${selectedEntry.projectedReadyDate}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItemId(null)}
                aria-label="Close planner"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {incomes.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 text-center space-y-3">
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                  Add your salary, bonus, or savings dates first to plan installments.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedItemId(null);
                    setShowBudgetPopup(true);
                  }}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 text-white text-xs sm:text-sm font-medium"
                >
                  Open Budget Allocation
                </button>
              </div>
            ) : (
              <>
                {selectedEntry.remainingToPlan > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/70 p-3 border border-slate-200 dark:border-slate-800">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      Auto-plan {formatMoney(selectedEntry.remainingToPlan, currency)} across paydays?
                    </span>
                    <button
                      type="button"
                      onClick={handleAutoDistribute}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Auto-Plan
                    </button>
                  </div>
                )}

                <form
                  onSubmit={handleAddAllocation}
                  className="space-y-2.5 border-b border-slate-100 dark:border-slate-800 pb-4"
                >
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Add Installment
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <select
                      value={allocIncomeId}
                      onChange={(e) => handleIncomeSelectChange(e.target.value)}
                      className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs sm:text-sm text-slate-900 dark:text-slate-100"
                    >
                      {incomes.map((inc) => {
                        const avail = incomeRemainingMap.get(inc.id) ?? 0;
                        return (
                          <option key={inc.id} value={inc.id}>
                            {inc.title} ({inc.expected_date}) · {formatMoney(avail, currency)} free
                          </option>
                        );
                      })}
                    </select>

                    <FormattedNumberInput
                      required
                      value={allocAmount}
                      onChange={setAllocAmount}
                      placeholder={`Amount (${currency})`}
                      className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                    />

                    <input
                      type="date"
                      required
                      value={allocDate}
                      onChange={(e) => setAllocDate(e.target.value)}
                      className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={allocNote}
                      onChange={(e) => setAllocNote(e.target.value)}
                      placeholder="Optional note"
                      className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs sm:text-sm font-medium whitespace-nowrap"
                    >
                      Add Step
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Installments ({selectedEntry.itemAllocs.length})
                    </div>

                    {selectedEntry.itemAllocs.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        {allocBulkMode && selectedAllocIds.size > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await onBulkCollectAllocations(Array.from(selectedAllocIds));
                                setSelectedAllocIds(new Set());
                                setAllocBulkMode(false);
                              }}
                              className="min-h-[32px] px-2.5 rounded-lg bg-violet-700 text-white text-xs font-medium"
                            >
                              Collect ({selectedAllocIds.size})
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  open: true,
                                  kind: 'allocation',
                                  ids: Array.from(selectedAllocIds),
                                  title: 'Delete Installments',
                                  message: `Remove ${selectedAllocIds.size} selected ${
                                    selectedAllocIds.size === 1 ? 'installment' : 'installments'
                                  }?`,
                                })
                              }
                              className="min-h-[32px] px-2.5 rounded-lg bg-rose-600 text-white text-xs font-medium"
                            >
                              Delete ({selectedAllocIds.size})
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAllocBulkMode((v) => !v);
                            setSelectedAllocIds(new Set());
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          {allocBulkMode ? 'Cancel' : 'Select'}
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedEntry.itemAllocs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      No installments assigned yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                      {selectedEntry.itemAllocs.map((alloc) => {
                        const inc = incomeMap.get(alloc.income_source_id);
                        const collected = alloc.is_collected === 1 || inc?.is_received === 1;
                        const isAllocSelected = selectedAllocIds.has(alloc.id);
                        return (
                          <div
                            key={alloc.id}
                            className="p-3 flex items-center justify-between gap-2.5 bg-white dark:bg-[#131C22]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {allocBulkMode ? (
                                <button
                                  type="button"
                                  onClick={() => toggleAllocSelected(alloc.id)}
                                  aria-label="Select installment"
                                  className="min-h-[34px] min-w-[34px] flex items-center justify-center shrink-0 text-violet-700 dark:text-violet-400"
                                >
                                  {isAllocSelected ? (
                                    <CheckSquare className="w-4 h-4" />
                                  ) : (
                                    <Square className="w-4 h-4 text-slate-400" />
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSaveAllocation({
                                      ...alloc,
                                      is_collected: collected ? 0 : 1,
                                    })
                                  }
                                  aria-label="Toggle installment collected"
                                  className={`min-h-[34px] min-w-[34px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                    collected
                                      ? 'bg-violet-700 text-white'
                                      : 'border border-slate-300 dark:border-slate-700 text-slate-400'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <div className="min-w-0">
                                <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {alloc.note || inc?.title || 'Installment'}
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1 font-mono tabular-nums">
                                  <Calendar className="w-3 h-3" />
                                  <span>{alloc.installment_date}</span>
                                  <span>·</span>
                                  <span>{collected ? 'Collected' : 'Scheduled'}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                {formatMoney(alloc.allocated_amount, currency)}
                              </span>
                              {!allocBulkMode && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      open: true,
                                      kind: 'allocation',
                                      ids: [alloc.id],
                                      title: 'Delete Installment',
                                      message: `Remove this ${formatMoney(
                                        alloc.allocated_amount,
                                        currency
                                      )} installment?`,
                                    })
                                  }
                                  aria-label="Remove installment"
                                  className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
        onConfirm={async () => {
          const { kind, ids } = confirmState;
          setConfirmState((s) => ({ ...s, open: false }));
          if (kind === 'wishlist') {
            await onDeleteItems(ids);
            setSelectedWishIds(new Set());
            setBulkMode(false);
          } else {
            await onDeleteAllocations(ids);
            setSelectedAllocIds(new Set());
            setAllocBulkMode(false);
          }
        }}
      />
    </div>
  );
};
