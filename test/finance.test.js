import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetUsage, duesSummary, financeSummary, hasNoData, missingData, monthlySummary } from '../src/finance.js';
import { emptyDb } from '../src/store.js';
import { testDb } from './fixture.js';

const db = testDb();

test('납부된 회비만 한 번 더해 잔액을 계산한다', () => {
  const result = financeSummary(db);
  assert.equal(result.duesIncome, 30000);
  assert.equal(result.totalIncome, 130000);
  assert.equal(result.balance, 70000);
});

test('기간을 지정하면 그 기간만 계산한다', () => {
  const result = financeSummary(db, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(result.totalIncome, 0);
  assert.equal(result.totalExpense, 60000);
});

test('월별 합계를 모두 더하면 전체 합계와 같다', () => {
  const months = monthlySummary(db);
  assert.deepEqual(months.map((m) => m.month), ['2026-09', '2026-10']);
  assert.equal(months.reduce((n, m) => n + m.income, 0), 130000);
});

test('예산 초과와 예산 0원을 구분한다', () => {
  const [event, other] = budgetUsage(db).categories;
  assert.equal(event.usagePercent, 120);
  assert.equal(event.overBudget, true);
  assert.equal(other.usagePercent, null);
  assert.equal(other.overBudget, false);
});

test('데이터가 없으면 금액과 인원이 모두 0이다', () => {
  const empty = emptyDb();
  const { totalIncome, totalExpense, balance } = financeSummary(empty);
  assert.deepEqual([totalIncome, totalExpense, balance], [0, 0, 0]);
  const dues = duesSummary(empty);
  assert.deepEqual([dues.totalCount, dues.paidCount, dues.unpaidCount, dues.unpaidAmount], [0, 0, 0, 0]);
  assert.deepEqual(monthlySummary(empty), []);
  assert.equal(hasNoData(empty), true);
});

test('등록되지 않은 영역만 부족하다고 알린다', () => {
  assert.deepEqual(missingData(db), []);
  assert.deepEqual(missingData({ ...db, events: [], budgets: [] }), ['예산', '행사']);
});
