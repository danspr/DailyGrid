import React, { useMemo, useState } from 'react';
import {
  BellRing,
  Calendar,
  Check,
  CheckSquare,
  Plus,
  Receipt,
  Repeat,
  Smartphone,
  Square,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { BillCategory, RecurringBill } from '../types/app';
import type { InAppBillAlertEvent } from '../services/notifications';
import { getClampedDueInfo, getMonthKey } from '../utils/budget';
import { formatMoney, generateId } from '../utils/currency';
import { FormattedNumberInput } from './FormattedNumberInput';
import { ConfirmDialog } from './ConfirmDialog';
import { useBodyScrollLock } from '../utils/scrollLock';

interface BillsViewProps {
  currency: string;
  bills: RecurringBill[];
  activeBillAlert: InAppBillAlertEvent | null;
  onDismissBillAlert: () => void;
  onSaveBill: (bill: Omit<RecurringBill, 'updated_at' | 'deleted'>) => Promise<void>;
  onBulkMarkPaid: (ids: string[], monthKey: string) => Promise<void>;
  onDeleteBills: (ids: string[]) => Promise<void>;
}

const BILL_CATEGORIES: { id: BillCategory; label: string; sampleTitle: string }[] = [
  { id: 'electricity', label: 'Electricity', sampleTitle: 'Home Electricity' },
  { id: 'internet', label: 'Internet', sampleTitle: 'Fiber Internet' },
  { id: 'mobile', label: 'Mobile Credit', sampleTitle: 'Mobile Plan / Credit' },
  { id: 'subscription', label: 'App Subscription', sampleTitle: 'Cloud & App Subscriptions' },
  { id: 'utilities', label: 'Water & Utilities', sampleTitle: 'Water & Gas' },
  { id: 'other', label: 'Other Monthly', sampleTitle: 'Monthly Service' },
];

function CategoryIcon({ category }: { category: BillCategory }) {
  switch (category) {
    case 'electricity':
      return <Zap className="w-4 h-4" />;
    case 'internet':
      return <Wifi className="w-4 h-4" />;
    case 'mobile':
      return <Smartphone className="w-4 h-4" />;
    case 'subscription':
      return <Repeat className="w-4 h-4" />;
    default:
      return <Receipt className="w-4 h-4" />;
  }
}

export const BillsView: React.FC<BillsViewProps> = ({
  currency,
  bills,
  activeBillAlert,
  onDismissBillAlert,
  onSaveBill,
  onBulkMarkPaid,
  onDeleteBills,
}) => {
  const [filter, setFilter] = useState<'all' | 'unpaid' | 'paid' | 'paused'>('all');
  const [showSheet, setShowSheet] = useState(false);
  const [editing, setEditing] = useState<RecurringBill | null>(null);
  useBodyScrollLock(showSheet);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<BillCategory>('electricity');
  const [amount, setAmount] = useState('');
  const [dueDay, setDueDay] = useState('10');
  const [remindDaysBefore, setRemindDaysBefore] = useState('3');
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState('');

  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    ids: string[];
    title: string;
    message: string;
  }>({ open: false, ids: [], title: '', message: '' });

  const now = new Date();
  const currentMonthKey = getMonthKey(now);

  const enriched = useMemo(() => {
    return bills
      .map((bill) => {
        const dueInfo = getClampedDueInfo(bill.due_day, now);
        const isPaidThisMonth = bill.last_paid_month === currentMonthKey;
        return { bill, dueInfo, isPaidThisMonth };
      })
      .sort((a, b) => {
        if (a.bill.is_active !== b.bill.is_active) return b.bill.is_active - a.bill.is_active;
        if (a.isPaidThisMonth !== b.isPaidThisMonth) return a.isPaidThisMonth ? 1 : -1;
        return a.bill.due_day - b.bill.due_day;
      });
  }, [bills, currentMonthKey]);

  const filteredBills = useMemo(() => {
    return enriched.filter(({ bill, isPaidThisMonth }) => {
      if (filter === 'paused') return bill.is_active === 0;
      if (filter === 'paid') return bill.is_active === 1 && isPaidThisMonth;
      if (filter === 'unpaid') return bill.is_active === 1 && !isPaidThisMonth;
      return true;
    });
  }, [enriched, filter]);

  const summary = useMemo(() => {
    const active = enriched.filter((e) => e.bill.is_active === 1);
    const monthlyTotal = active.reduce((s, e) => s + e.bill.amount, 0);
    const paidThisMonth = active
      .filter((e) => e.isPaidThisMonth)
      .reduce((s, e) => s + e.bill.amount, 0);
    const remainingDue = active
      .filter((e) => !e.isPaidThisMonth)
      .reduce((s, e) => s + e.bill.amount, 0);
    const unpaidActive = active
      .filter((e) => !e.isPaidThisMonth)
      .sort((a, b) => a.dueInfo.daysUntilDue - b.dueInfo.daysUntilDue);
    const nextDue = unpaidActive[0] ?? null;
    return {
      monthlyTotal,
      paidThisMonth,
      remainingDue,
      unpaidCount: unpaidActive.length,
      nextDue,
    };
  }, [enriched]);

  const openNew = (presetCategory?: BillCategory) => {
    const cat = presetCategory ?? 'electricity';
    const preset = BILL_CATEGORIES.find((c) => c.id === cat);
    setEditing(null);
    setTitle(presetCategory && preset ? preset.sampleTitle : '');
    setCategory(cat);
    setAmount('');
    setDueDay(String(Math.min(28, now.getDate())));
    setRemindDaysBefore('3');
    setIsActive(true);
    setNotes('');
    setShowSheet(true);
  };

  const openEdit = (bill: RecurringBill) => {
    setEditing(bill);
    setTitle(bill.title);
    setCategory(bill.category);
    setAmount(String(bill.amount));
    setDueDay(String(bill.due_day));
    setRemindDaysBefore(String(bill.remind_days_before));
    setIsActive(bill.is_active === 1);
    setNotes(bill.notes);
    setShowSheet(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Number(amount);
    const parsedDay = Math.max(1, Math.min(31, Math.round(Number(dueDay) || 1)));
    const parsedRemind = Math.max(0, Math.min(14, Math.round(Number(remindDaysBefore) || 0)));
    if (!title.trim() || !Number.isFinite(numAmt) || numAmt <= 0) return;

    await onSaveBill({
      id: editing?.id ?? generateId('bill'),
      title: title.trim(),
      category,
      amount: numAmt,
      due_day: parsedDay,
      remind_days_before: parsedRemind,
      is_active: isActive ? 1 : 0,
      last_paid_month: editing?.last_paid_month ?? null,
      notes: notes.trim(),
    });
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
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Recurring Bills
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Monthly obligations auto-deducted from your wishlist discretionary budget
          </p>
        </div>

        <button
          type="button"
          onClick={() => openNew()}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs sm:text-sm font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Add Bill</span>
        </button>
      </div>

      {/* Upcoming / Overdue Bill Reminder Banner */}
      {activeBillAlert && (
        <div className="rounded-2xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <BellRing className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                {activeBillAlert.title}
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {activeBillAlert.message}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={async () => {
                await onBulkMarkPaid([activeBillAlert.billId], activeBillAlert.monthKey);
                onDismissBillAlert();
              }}
              className="min-h-[36px] px-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
            >
              Mark Paid
            </button>
            <button
              type="button"
              onClick={onDismissBillAlert}
              className="min-h-[36px] px-2.5 rounded-xl border border-violet-200 dark:border-violet-800 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
            Monthly Deduction
          </div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1 truncate">
            {formatMoney(summary.monthlyTotal, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
            Paid ({currentMonthKey})
          </div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-violet-700 dark:text-violet-400 mt-1 truncate">
            {formatMoney(summary.paidThisMonth, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
            Remaining Due
          </div>
          <div className="font-mono text-base sm:text-xl font-semibold tabular-nums text-amber-700 dark:text-amber-400 mt-1 truncate">
            {formatMoney(summary.remainingDue, currency)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400">
            Next Due
          </div>
          <div className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1 truncate">
            {summary.nextDue
              ? summary.nextDue.dueInfo.daysUntilDue < 0
                ? `${summary.nextDue.bill.title} (Overdue)`
                : summary.nextDue.dueInfo.daysUntilDue === 0
                ? `${summary.nextDue.bill.title} (Today)`
                : `${summary.nextDue.bill.title} (${summary.nextDue.dueInfo.daysUntilDue}d)`
              : 'All settled'}
          </div>
        </div>
      </div>

      {/* Filter Bar + Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl overflow-x-auto max-w-full">
          {(
            [
              ['all', 'All'],
              ['unpaid', 'Unpaid'],
              ['paid', 'Paid'],
              ['paused', 'Paused'],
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

        {filteredBills.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {bulkMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedIds.size === filteredBills.length) {
                      setSelectedIds(new Set());
                    } else {
                      setSelectedIds(new Set(filteredBills.map((e) => e.bill.id)));
                    }
                  }}
                  className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  {selectedIds.size === filteredBills.length ? 'None' : 'All'}
                </button>
                {selectedIds.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        await onBulkMarkPaid(Array.from(selectedIds), currentMonthKey);
                        setSelectedIds(new Set());
                        setBulkMode(false);
                      }}
                      className="min-h-[36px] px-2.5 rounded-xl bg-violet-700 text-white text-xs font-medium"
                    >
                      Mark Paid ({selectedIds.size})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          open: true,
                          ids: Array.from(selectedIds),
                          title: 'Delete Recurring Bills',
                          message: `Delete ${selectedIds.size} selected recurring ${
                            selectedIds.size === 1 ? 'bill' : 'bills'
                          }? Discretionary budget projections will update automatically.`,
                        })
                      }
                      className="min-h-[36px] px-2.5 rounded-xl bg-rose-600 text-white text-xs font-medium"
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
              className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {bulkMode ? 'Cancel' : 'Select'}
            </button>
          </div>
        )}
      </div>

      {/* Empty State or List */}
      {filteredBills.length === 0 ? (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-6 sm:p-10 text-center space-y-4">
          <Receipt className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
              {bills.length === 0 ? 'No recurring bills yet' : 'No bills in this filter'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
              Add electricity, internet, mobile credit, or app subscriptions so your wishlist budget stays realistic every month.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {(
              [
                ['electricity', 'Electricity'],
                ['internet', 'Internet'],
                ['mobile', 'Mobile Credit'],
                ['subscription', 'Subscription'],
              ] as const
            ).map(([cat, label]) => (
              <button
                key={cat}
                type="button"
                onClick={() => openNew(cat)}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="bg-white dark:bg-[#131C22] border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filteredBills.map(({ bill, dueInfo, isPaidThisMonth }) => {
            const isSelected = selectedIds.has(bill.id);
            const catMeta = BILL_CATEGORIES.find((c) => c.id === bill.category);

            let dueText = 'Paused';
            let dueTone = 'text-slate-400';
            if (bill.is_active === 1) {
              if (isPaidThisMonth) {
                dueText = `Paid (${currentMonthKey})`;
                dueTone = 'text-violet-700 dark:text-violet-400 font-medium';
              } else if (dueInfo.daysUntilDue < 0) {
                dueText = `Overdue ${Math.abs(dueInfo.daysUntilDue)}d`;
                dueTone = 'text-rose-600 dark:text-rose-400 font-medium';
              } else if (dueInfo.daysUntilDue === 0) {
                dueText = 'Due today';
                dueTone = 'text-amber-700 dark:text-amber-400 font-medium';
              } else {
                dueText = `Due in ${dueInfo.daysUntilDue}d`;
                dueTone =
                  dueInfo.daysUntilDue <= bill.remind_days_before
                    ? 'text-amber-700 dark:text-amber-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400';
              }
            }

            return (
              <div
                key={bill.id}
                className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {bulkMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelected(bill.id)}
                      aria-label={`Select ${bill.title}`}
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
                        onSaveBill({
                          ...bill,
                          last_paid_month: isPaidThisMonth ? null : currentMonthKey,
                        })
                      }
                      aria-label={
                        isPaidThisMonth
                          ? `Mark ${bill.title} unpaid`
                          : `Mark ${bill.title} paid for ${currentMonthKey}`
                      }
                      className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        isPaidThisMonth
                          ? 'bg-violet-700 text-white'
                          : 'border border-slate-300 dark:border-slate-700 text-slate-400 hover:border-violet-600'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-violet-700 dark:text-violet-400 shrink-0">
                        <CategoryIcon category={bill.category} />
                      </span>
                      <span className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {bill.title}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      <span>{catMeta?.label ?? bill.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Calendar className="w-3 h-3" />
                        Day {dueInfo.day}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={dueTone}>{dueText}</span>
                      {bill.remind_days_before > 0 && bill.is_active === 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Alert -{bill.remind_days_before}d</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-12 sm:pl-0">
                  <div className="sm:text-right">
                    <div className="font-mono text-sm sm:text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatMoney(bill.amount, currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {bill.is_active === 1 ? 'Monthly deduction' : 'Paused'}
                    </div>
                  </div>

                  {!bulkMode && (
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEdit(bill)}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            open: true,
                            ids: [bill.id],
                            title: 'Delete Recurring Bill',
                            message: `Delete "${bill.title}"? Monthly discretionary funds for your wishlist will increase by ${formatMoney(
                              bill.amount,
                              currency
                            )}.`,
                          })
                        }
                        aria-label={`Delete ${bill.title}`}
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
      )}

      {/* Add / Edit Recurring Bill Modal (Full-screen on Mobile) */}
      {showSheet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4 overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? 'Edit Recurring Bill' : 'Add Recurring Bill'}
        >
          <div className="w-full h-full sm:h-auto sm:max-w-lg bg-white dark:bg-[#131C22] rounded-none sm:rounded-3xl sm:border border-slate-200 dark:border-slate-800 p-4 sm:p-6 sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800 sm:border-0 sm:pb-0">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editing ? 'Edit Recurring Bill' : 'Add Recurring Bill'}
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

            <form onSubmit={handleSaveForm} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Bill Name
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Home Electricity, Fiber Wi-Fi"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as BillCategory)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {BILL_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Monthly Amount ({currency})
                  </label>
                  <FormattedNumberInput
                    required
                    value={amount}
                    onChange={setAmount}
                    placeholder="50"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Due Day of Month (1–31)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    required
                    value={dueDay}
                    onChange={(e) => setDueDay(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Remind Before Due
                  </label>
                  <select
                    value={remindDaysBefore}
                    onChange={(e) => setRemindDaysBefore(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="0">On due day</option>
                    <option value="1">1 day before</option>
                    <option value="2">2 days before</option>
                    <option value="3">3 days before</option>
                    <option value="5">5 days before</option>
                    <option value="7">7 days before</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-3 min-h-[40px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded accent-violet-700"
                />
                <span className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                  Active (auto-deduct monthly from discretionary wishlist budget)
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
                  placeholder="Optional customer ID or note"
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
                  {editing ? 'Save Changes' : 'Save Bill'}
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
          await onDeleteBills(ids);
          setSelectedIds(new Set());
          setBulkMode(false);
        }}
      />
    </div>
  );
};
