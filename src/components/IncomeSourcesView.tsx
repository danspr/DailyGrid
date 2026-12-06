import React, { useMemo, useState } from 'react';
import { Calendar, Check, CheckSquare, Plus, Square, Trash2, Wallet, X } from 'lucide-react';
import type {
  FundingAllocation,
  IncomeSource,
  IncomeSourceType,
  RecurringBill,
  WishlistItem,
} from '../types/app';
import { formatMoney, generateId } from '../utils/currency';
import { computeDiscretionaryBudget } from '../utils/budget';
import { formatDateKey } from '../services/prayerTimes';
import { FormattedNumberInput } from './FormattedNumberInput';
import { ConfirmDialog } from './ConfirmDialog';
import { useBodyScrollLock } from '../utils/scrollLock';

interface IncomeSourcesViewProps {
  currency: string;
  incomes: IncomeSource[];
  allocations: FundingAllocation[];
  bills: RecurringBill[];
  wishlistItems: WishlistItem[];
  onSaveIncome: (income: Omit<IncomeSource, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkCreateIncomes: (incomes: Omit<IncomeSource, 'updated_at' | 'deleted'>[]) => Promise<void>;
  onBulkMarkReceived: (ids: string[]) => Promise<void>;
  onDeleteIncomes: (ids: string[]) => Promise<void>;
}

export const IncomeSourcesView: React.FC<IncomeSourcesViewProps> = ({
  currency,
  incomes,
  allocations,
  bills,
  wishlistItems,
  onSaveIncome,
  onBulkCreateIncomes,
  onBulkMarkReceived,
  onDeleteIncomes,
}) => {
  const [showSheet, setShowSheet] = useState(false);
  useBodyScrollLock(showSheet);
  const [editing, setEditing] = useState<IncomeSource | null>(null);
  const [title, setTitle] = useState('');
  const [sourceType, setSourceType] = useState<IncomeSourceType>('salary');
  const [amount, setAmount] = useState('');
  const [expectedDate, setExpectedDate] = useState(() => formatDateKey(new Date()));
  const [repeatMonths, setRepeatMonths] = useState(1);
  const [isReceived, setIsReceived] = useState(false);
  const [notes, setNotes] = useState('');

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    ids: string[];
    title: string;
    message: string;
  }>({ open: false, ids: [], title: '', message: '' });

  const itemMap = useMemo(() => {
    const m = new Map<string, WishlistItem>();
    for (const w of wishlistItems) m.set(w.id, w);
    return m;
  }, [wishlistItems]);

  const budgetProjection = useMemo(
    () => computeDiscretionaryBudget(incomes, allocations, bills),
    [incomes, allocations, bills]
  );

  const enriched = useMemo(() => {
    return incomes.map((inc) => {
      const linked = allocations.filter((a) => a.income_source_id === inc.id);
      const breakdown = budgetProjection.perIncome.get(inc.id);
      const committed = breakdown?.allocated ?? linked.reduce((s, a) => s + a.allocated_amount, 0);
      const billDeduction = breakdown?.billDeduction ?? 0;
      const free = breakdown?.discretionaryRemaining ?? Math.max(0, inc.amount - committed);
      const overCommitted = breakdown?.overCommitted ?? 0;
      return { inc, linked, committed, billDeduction, free, overCommitted };
    });
  }, [incomes, allocations, budgetProjection]);

  const summary = useMemo(() => {
    return {
      totalExpected: budgetProjection.totalExpected,
      totalReceived: budgetProjection.totalReceived,
      monthlyBillsTotal: budgetProjection.monthlyBillsTotal,
      totalBillsReserved: budgetProjection.totalBillsReserved,
      totalCommitted: budgetProjection.totalAllocated,
      totalFree: budgetProjection.totalDiscretionaryFree,
      totalOverCommitted: budgetProjection.totalOverCommitted,
    };
  }, [budgetProjection]);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setSourceType('salary');
    setAmount('');
    setExpectedDate(formatDateKey(new Date()));
    setRepeatMonths(1);
    setIsReceived(false);
    setNotes('');
    setShowSheet(true);
  };

  const openEdit = (inc: IncomeSource) => {
    setEditing(inc);
    setTitle(inc.title);
    setSourceType(inc.source_type);
    setAmount(String(inc.amount));
    setExpectedDate(inc.expected_date);
    setRepeatMonths(1);
    setIsReceived(inc.is_received === 1);
    setNotes(inc.notes);
    setShowSheet(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Number(amount);
    if (!title.trim() || !Number.isFinite(numAmt) || numAmt <= 0 || !expectedDate) return;

    if (editing) {
      await onSaveIncome({
        id: editing.id,
        title: title.trim(),
        source_type: sourceType,
        amount: numAmt,
        expected_date: expectedDate,
        is_received: isReceived ? 1 : 0,
        notes: notes.trim(),
      });
    } else {
      const [y, m, d] = expectedDate.split('-').map(Number);
      const batch: Omit<IncomeSource, 'updated_at' | 'deleted'>[] = [];
      for (let i = 0; i < repeatMonths; i++) {
        const dt = new Date(y, (m || 1) - 1 + i, d || 1);
        const dateStr = formatDateKey(dt);
        const label =
          repeatMonths > 1
            ? `${title.trim()} (${dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })})`
            : title.trim();
        batch.push({
          id: generateId('inc'),
          title: label,
          source_type: sourceType,
          amount: numAmt,
          expected_date: dateStr,
          is_received: i === 0 && isReceived ? 1 : 0,
          notes: notes.trim(),
        });
      }
      await onBulkCreateIncomes(batch);
    }
    setShowSheet(false);
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="font-display text-lg sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Budget Allocation
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Salary, bonus, and savings arrival dates
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Income Date
        </button>
      </div>

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Planned Inflow</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1 truncate">
            {formatMoney(summary.totalExpected, currency)}
          </div>
          <div className="text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
            Received: {formatMoney(summary.totalReceived, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Recurring Bills</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-rose-600 dark:text-rose-400 mt-1 truncate">
            -{formatMoney(summary.totalBillsReserved, currency)}
          </div>
          <div className="text-[10px] sm:text-[11px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
            {formatMoney(summary.monthlyBillsTotal, currency)}/mo active
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Wishlist Planned</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-1 truncate">
            {formatMoney(summary.totalCommitted, currency)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">Discretionary Free</div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-violet-700 dark:text-violet-400 mt-1 truncate">
            {formatMoney(summary.totalFree, currency)}
          </div>
          {summary.totalOverCommitted > 0 && (
            <div className="text-[10px] sm:text-[11px] font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5 truncate">
              Over by {formatMoney(summary.totalOverCommitted, currency)}
            </div>
          )}
        </div>
      </div>

      {enriched.length === 0 ? (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-6 sm:p-10 text-center">
          <Wallet className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 mt-3">
            No budget entries yet
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Add your monthly salary paydays, bonuses, or savings dates to fund your wishlist items.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-4 min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Add Salary or Bonus
          </button>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                Payday Schedule
              </h3>
              <span className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                Tap check to mark received
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {bulkMode && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.size === enriched.length) setSelectedIds(new Set());
                      else setSelectedIds(new Set(enriched.map((e) => e.inc.id)));
                    }}
                    className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {selectedIds.size === enriched.length ? 'None' : 'All'}
                  </button>
                  {selectedIds.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await onBulkMarkReceived(Array.from(selectedIds));
                          setSelectedIds(new Set());
                          setBulkMode(false);
                        }}
                        className="min-h-[34px] px-2.5 rounded-xl bg-violet-700 text-white text-xs font-medium"
                      >
                        Received ({selectedIds.size})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            ids: Array.from(selectedIds),
                            title: 'Delete Income Entries',
                            message: `Delete ${selectedIds.size} selected income ${
                              selectedIds.size === 1 ? 'entry' : 'entries'
                            }? Linked installments will also be removed.`,
                          })
                        }
                        className="min-h-[34px] px-2.5 rounded-xl bg-rose-600 text-white text-xs font-medium"
                      >
                        Delete ({selectedIds.size})
                      </button>
                    </>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setBulkMode((v) => !v);
                  setSelectedIds(new Set());
                }}
                className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {bulkMode ? 'Cancel' : 'Select'}
              </button>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {enriched.map(({ inc, linked, committed, billDeduction, free, overCommitted }) => {
              const isSelected = selectedIds.has(inc.id);
              return (
                <div
                  key={inc.id}
                  className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    {bulkMode ? (
                      <button
                        type="button"
                        onClick={() => toggleSelected(inc.id)}
                        aria-label={`Select ${inc.title}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center shrink-0 text-violet-700 dark:text-violet-400"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-5 h-5" />
                        ) : (
                          <Square className="w-5 h-5 text-slate-400" />
                        )}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          onSaveIncome({
                            ...inc,
                            is_received: inc.is_received === 1 ? 0 : 1,
                          })
                        }
                        aria-label={`Mark ${inc.title} received`}
                        className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          inc.is_received === 1
                            ? 'bg-violet-700 text-white'
                            : 'border border-slate-300 dark:border-slate-700 text-slate-400 hover:border-violet-600'
                        }`}
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    )}

                    <div className="min-w-0">
                      <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {inc.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Calendar className="w-3 h-3" />
                          {inc.expected_date}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="capitalize">{inc.source_type}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            inc.is_received === 1
                              ? 'text-violet-700 dark:text-violet-400 font-medium'
                              : ''
                          }
                        >
                          {inc.is_received === 1 ? 'Received' : 'Expected'}
                        </span>
                      </div>

                      {linked.length > 0 && (
                        <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Used:{' '}
                          {linked
                            .map((a) => {
                              const w = itemMap.get(a.wishlist_item_id);
                              return `${w?.name ?? 'Item'} (${formatMoney(a.allocated_amount, currency)})`;
                            })
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-12 sm:pl-0">
                    <div className="sm:text-right">
                      <div className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {formatMoney(inc.amount, currency)}
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        Free: {formatMoney(free, currency)} · Used: {formatMoney(committed, currency)}
                        {billDeduction > 0 ? ` · Bills: -${formatMoney(billDeduction, currency)}` : ''}
                      </div>
                      {overCommitted > 0 && (
                        <div className="font-mono text-[11px] tabular-nums text-rose-600 dark:text-rose-400">
                          Over-committed by {formatMoney(overCommitted, currency)}
                        </div>
                      )}
                    </div>

                    {!bulkMode && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => openEdit(inc)}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              open: true,
                              ids: [inc.id],
                              title: 'Delete Income Entry',
                              message: `Delete "${inc.title}"? Any wishlist installments linked to this payday will also be removed.`,
                            })
                          }
                          aria-label={`Delete ${inc.title}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Add / Edit Income Popup (Full-screen on Mobile) */}
      {showSheet && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit Income Entry' : 'Add Income Date'}
        >
          <div className="w-full h-full sm:h-auto sm:max-w-lg bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Edit Income Entry' : 'Add Income Date'}
              </h2>
              <button
                type="button"
                onClick={() => setShowSheet(false)}
                aria-label="Close"
                className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Source Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Monthly Salary, Bonus"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Type
                  </label>
                  <select
                    value={sourceType}
                    onChange={(e) => setSourceType(e.target.value as IncomeSourceType)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="salary">Salary</option>
                    <option value="bonus">Bonus</option>
                    <option value="freelance">Freelance</option>
                    <option value="savings">Savings</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount ({currency})
                  </label>
                  <FormattedNumberInput
                    required
                    value={amount}
                    onChange={setAmount}
                    placeholder="3,000"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date Money Arrives
                  </label>
                  <input
                    type="date"
                    required
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                {!editing && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Repeat Monthly
                    </label>
                    <select
                      value={repeatMonths}
                      onChange={(e) => setRepeatMonths(Number(e.target.value))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                    >
                      <option value={1}>One-time entry</option>
                      <option value={3}>Next 3 months</option>
                      <option value={6}>Next 6 months</option>
                      <option value={12}>Next 12 months</option>
                    </select>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-3 min-h-[40px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isReceived}
                  onChange={(e) => setIsReceived(e.target.checked)}
                  className="w-4 h-4 rounded accent-violet-700"
                />
                <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  Already received / in hand
                </span>
              </label>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional note"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowSheet(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors"
                >
                  {editing ? 'Save Entry' : 'Save Income'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        onCancel={() => setConfirmState((s) => ({ ...s, open: false }))}
        onConfirm={async () => {
          const ids = confirmState.ids;
          setConfirmState((s) => ({ ...s, open: false }));
          await onDeleteIncomes(ids);
          setSelectedIds(new Set());
          setBulkMode(false);
        }}
      />
    </div>
  );
};
