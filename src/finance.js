// 금액과 비율은 모두 이 파일에서 계산합니다. 화면과 AI Agent가 같은 결과를 사용합니다.

export const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD

const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0);
export const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

function groupByCategory(items) {
  const result = {};
  for (const { category, amount } of items) result[category] = (result[category] ?? 0) + amount;
  return result;
}

// from, to를 생략하면 전체 기간을 계산합니다.
export function financeSummary(db, { from, to } = {}) {
  const inRange = (date) => (!from || date >= from) && (!to || date <= to);
  const paid = db.students.filter((s) => s.paid && inRange(s.paidAt));
  const items = db.transactions.filter((t) => inRange(t.date));
  const incomes = items.filter((t) => t.type === 'income');
  const expenses = items.filter((t) => t.type === 'expense');

  // 회비는 납부 기록에서만 더하므로 두 번 계산되지 않습니다.
  const duesIncome = sum(paid, (s) => s.dueAmount);
  const otherIncome = sum(incomes, (t) => t.amount);
  const totalIncome = duesIncome + otherIncome;
  const totalExpense = sum(expenses, (t) => t.amount);
  return {
    from: from ?? null,
    to: to ?? null,
    recordCount: paid.length + items.length,
    duesIncome,
    otherIncome,
    totalIncome,
    totalExpense,
    balance: totalIncome - totalExpense,
    incomeByCategory: { 학생회비: duesIncome, ...groupByCategory(incomes) },
    expenseByCategory: groupByCategory(expenses),
  };
}

export function monthlySummary(db) {
  const dates = [
    ...db.students.filter((s) => s.paid).map((s) => s.paidAt),
    ...db.transactions.map((t) => t.date),
  ];
  const months = [...new Set(dates.map((date) => date.slice(0, 7)))].sort();
  return months.map((month) => {
    const { totalIncome, totalExpense } = financeSummary(db, { from: `${month}-01`, to: `${month}-31` });
    return { month, income: totalIncome, expense: totalExpense };
  });
}

export function budgetUsage(db) {
  const spentBy = financeSummary(db).expenseByCategory;
  const categories = db.budgets.map(({ category, amount }) => {
    const spent = spentBy[category] ?? 0;
    return {
      category,
      budget: amount,
      spent,
      remaining: amount - spent,
      usagePercent: percent(spent, amount), // 예산이 0원이면 null
      overBudget: spent > amount,
    };
  });
  const totalBudget = sum(categories, (c) => c.budget);
  const totalSpent = sum(categories, (c) => c.spent);
  return { totalBudget, totalSpent, usagePercent: percent(totalSpent, totalBudget), categories };
}

export function duesSummary(db) {
  const paid = db.students.filter((s) => s.paid);
  const unpaid = db.students.filter((s) => !s.paid);
  return {
    totalCount: db.students.length,
    paidCount: paid.length,
    unpaidCount: unpaid.length,
    paidAmount: sum(paid, (s) => s.dueAmount),
    unpaidAmount: sum(unpaid, (s) => s.dueAmount),
    paidPercent: percent(paid.length, db.students.length),
  };
}

// 아직 등록되지 않은 영역의 이름입니다. AI 분석에서 부족한 데이터를 안내할 때 사용합니다.
const DATA_AREAS = {
  '수입·지출': (db) => financeSummary(db).recordCount,
  예산: (db) => db.budgets.length,
  학생회비: (db) => db.students.length,
  행사: (db) => db.events.length,
};
export const missingData = (db) => Object.keys(DATA_AREAS).filter((area) => !DATA_AREAS[area](db));
export const hasNoData = (db) => missingData(db).length === Object.keys(DATA_AREAS).length;

export function eventSummary(db, now = today()) {
  return db.events.map((e) => ({
    title: e.title,
    date: e.date,
    status: e.date < now ? '종료' : '예정',
    capacity: e.capacity,
    applicantCount: e.applicants.length,
    fillPercent: percent(e.applicants.length, e.capacity),
  }));
}
