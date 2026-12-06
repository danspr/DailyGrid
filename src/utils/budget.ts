import type { FundingAllocation, IncomeSource, RecurringBill } from '../types/app';

export function getMonthKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getClampedDueInfo(dueDay: number, refDate = new Date()): {
  day: number;
  dateKey: string;
  monthKey: string;
  daysUntilDue: number;
} {
  const year = refDate.getFullYear();
  const monthIdx = refDate.getMonth();
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const clampedDay = Math.max(1, Math.min(daysInMonth, Math.round(dueDay) || 1));
  const monthStr = String(monthIdx + 1).padStart(2, '0');
  const dayStr = String(clampedDay).padStart(2, '0');
  return {
    day: clampedDay,
    dateKey: `${year}-${monthStr}-${dayStr}`,
    monthKey: `${year}-${monthStr}`,
    daysUntilDue: clampedDay - refDate.getDate(),
  };
}

export interface IncomeDiscretionaryBreakdown {
  incomeId: string;
  allocated: number;
  billDeduction: number;
  discretionaryRemaining: number;
  overCommitted: number;
}

export interface BudgetProjectionSummary {
  monthlyBillsTotal: number;
  totalExpected: number;
  totalReceived: number;
  totalBillsReserved: number;
  totalAllocated: number;
  totalDiscretionaryFree: number;
  totalOverCommitted: number;
  perIncome: Map<string, IncomeDiscretionaryBreakdown>;
}

/**
 * Automatically deducts active monthly recurring bills from each month's projected income
 * before calculating realistic discretionary funds available for wishlist installments.
 */
export function computeDiscretionaryBudget(
  incomes: IncomeSource[],
  allocations: FundingAllocation[],
  bills: RecurringBill[]
): BudgetProjectionSummary {
  const activeBills = bills.filter((b) => b.is_active === 1);
  const monthlyBillsTotal = activeBills.reduce((s, b) => s + Math.max(0, b.amount), 0);

  const allocatedByIncome = new Map<string, number>();
  for (const alloc of allocations) {
    allocatedByIncome.set(
      alloc.income_source_id,
      (allocatedByIncome.get(alloc.income_source_id) ?? 0) + alloc.allocated_amount
    );
  }

  const byMonth = new Map<string, IncomeSource[]>();
  for (const inc of incomes) {
    const monthKey = inc.expected_date.slice(0, 7);
    const list = byMonth.get(monthKey) ?? [];
    list.push(inc);
    byMonth.set(monthKey, list);
  }

  const perIncome = new Map<string, IncomeDiscretionaryBreakdown>();
  let totalBillsReserved = 0;

  for (const [, monthIncomes] of byMonth) {
    const sorted = [...monthIncomes].sort((a, b) =>
      a.expected_date.localeCompare(b.expected_date)
    );
    let remainingMonthBills = monthlyBillsTotal;

    for (const inc of sorted) {
      const billDeduction = Number(
        Math.min(Math.max(0, inc.amount), remainingMonthBills).toFixed(2)
      );
      remainingMonthBills = Number(Math.max(0, remainingMonthBills - billDeduction).toFixed(2));
      totalBillsReserved += billDeduction;

      const allocated = allocatedByIncome.get(inc.id) ?? 0;
      const discretionaryRemaining = Number(
        Math.max(0, inc.amount - billDeduction - allocated).toFixed(2)
      );
      const overCommitted = Number(
        Math.max(0, billDeduction + allocated - inc.amount).toFixed(2)
      );

      perIncome.set(inc.id, {
        incomeId: inc.id,
        allocated,
        billDeduction,
        discretionaryRemaining,
        overCommitted,
      });
    }
  }

  const totalExpected = incomes.reduce((s, inc) => s + inc.amount, 0);
  const totalReceived = incomes
    .filter((inc) => inc.is_received === 1)
    .reduce((s, inc) => s + inc.amount, 0);
  const totalAllocated = allocations.reduce((s, a) => s + a.allocated_amount, 0);

  let totalDiscretionaryFree = 0;
  let totalOverCommitted = 0;
  for (const entry of perIncome.values()) {
    totalDiscretionaryFree += entry.discretionaryRemaining;
    totalOverCommitted += entry.overCommitted;
  }

  return {
    monthlyBillsTotal: Number(monthlyBillsTotal.toFixed(2)),
    totalExpected: Number(totalExpected.toFixed(2)),
    totalReceived: Number(totalReceived.toFixed(2)),
    totalBillsReserved: Number(totalBillsReserved.toFixed(2)),
    totalAllocated: Number(totalAllocated.toFixed(2)),
    totalDiscretionaryFree: Number(totalDiscretionaryFree.toFixed(2)),
    totalOverCommitted: Number(totalOverCommitted.toFixed(2)),
    perIncome,
  };
}
