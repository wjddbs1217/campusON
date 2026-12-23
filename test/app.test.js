import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';
import { createAgent } from '../src/agent/agent.js';
import { testDb } from './fixture.js';

// 테스트마다 임시 데이터 파일을 써서 실제 data/db.json은 건드리지 않습니다.
async function start(t, { login = true, db = testDb() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-on-'));
  const file = path.join(dir, 'db.json');
  if (db) fs.writeFileSync(file, JSON.stringify(db));
  const store = createStore(file);
  const app = createApp({ store, agent: createAgent(), adminPassword: 'test-password' });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let cookie = '';
  const call = async (method, url, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { status: response.status, body: await response.json() };
  };
  if (login) assert.equal((await call('POST', '/login', { password: 'test-password' })).status, 200);
  return { call, store, file };
}

test('로그인하지 않으면 조회, 변경, 승인을 모두 막는다', async (t) => {
  const { call } = await start(t, { login: false });
  assert.equal((await call('POST', '/login', { password: 'wrong' })).status, 401);
  assert.equal((await call('GET', '/state')).status, 401);
  assert.equal((await call('PATCH', '/students/s2/dues', { paid: true })).status, 401);
  assert.equal((await call('POST', '/agent/drafts/any/approve', {})).status, 401);
});

test('로그아웃하면 다시 접근할 수 없다', async (t) => {
  const { call } = await start(t);
  await call('POST', '/logout');
  assert.equal((await call('GET', '/state')).status, 401);
});

test('납부 처리와 취소가 납부율과 잔액에 반영된다', async (t) => {
  const { call } = await start(t);
  const before = (await call('GET', '/state')).body;
  await call('PATCH', '/students/s2/dues', { paid: true });
  const after = (await call('GET', '/state')).body;
  assert.equal(after.dues.paidCount, before.dues.paidCount + 1);
  assert.equal(after.finance.balance, before.finance.balance + 30000);
  await call('PATCH', '/students/s2/dues', { paid: false });
  assert.equal((await call('GET', '/state')).body.finance.balance, before.finance.balance);
});

test('행사 정원 초과, 중복 신청, 종료된 행사 신청을 막는다', async (t) => {
  const { call } = await start(t);
  const { body: event } = await call('POST', '/events', { title: '테스트', date: '2999-01-01', place: '강당', capacity: 1 });
  const url = `/events/${event.id}/applicants`;
  assert.equal((await call('POST', url, { studentId: 's1' })).status, 201);
  assert.match((await call('POST', url, { studentId: 's1' })).body.error, /이미 신청/);
  assert.match((await call('POST', url, { studentId: 's2' })).body.error, /정원/);
  assert.equal((await call('DELETE', `${url}/s1`)).status, 200);
  assert.equal((await call('POST', url, { studentId: 's2' })).status, 201);
  assert.equal((await call('POST', '/events/e1/applicants', { studentId: 's2' })).status, 409);
});

test('잘못된 거래는 저장하지 않는다', async (t) => {
  const { call, store } = await start(t);
  const valid = { type: 'expense', category: '행사비', description: '포스터', amount: 1000, date: '2026-12-01' };
  const count = store.read().transactions.length;
  for (const wrong of [{ amount: 0 }, { amount: -1 }, { amount: 1.5 }, { amount: '1000' }, { date: '2026-02-30' }, { category: '없는 분류' }, { description: ' ' }, { type: 'x' }]) {
    assert.equal((await call('POST', '/transactions', { ...valid, ...wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal(store.read().transactions.length, count);
  assert.equal((await call('POST', '/transactions', valid)).status, 201);
  assert.equal(store.read().transactions.length, count + 1);
});

test('보고서는 승인한 뒤에만, 한 번만 저장된다', async (t) => {
  const { call, store } = await start(t);
  const { body: draft } = await call('POST', '/agent/drafts', { request: '결산 보고서' });
  assert.equal(draft.status, 'pending');
  assert.equal(store.read().reports.length, 0);
  assert.equal((await call('POST', '/agent/drafts', { request: '하나 더' })).status, 409);

  const url = `/agent/drafts/${draft.id}`;
  assert.equal((await call('POST', `${url}/approve`, { title: '', content: '내용' })).status, 400);
  assert.equal(store.read().reports.length, 0);

  assert.equal((await call('POST', `${url}/approve`, { title: '수정한 제목', content: '수정한 내용' })).status, 201);
  assert.equal(store.read().reports[0].content, '수정한 내용');
  assert.equal((await call('POST', `${url}/approve`, { title: '제목', content: '내용' })).status, 409);
  assert.equal(store.read().reports.length, 1);
});

test('반려한 초안은 저장되지 않고 다시 승인할 수 없다', async (t) => {
  const { call, store } = await start(t);
  const { body: draft } = await call('POST', '/agent/drafts', { request: '결산 보고서' });
  await call('POST', `/agent/drafts/${draft.id}/reject`, {});
  assert.equal((await call('POST', `/agent/drafts/${draft.id}/approve`, { title: '제목', content: '내용' })).status, 409);
  assert.equal(store.read().reports.length, 0);
  assert.equal((await call('GET', '/state')).body.draft, null);
});

test('처음 실행하면 모든 데이터가 비어 있고 Agent는 초안을 만들지 않는다', async (t) => {
  const { call } = await start(t, { db: null });
  const { body } = await call('GET', '/state');
  for (const key of ['students', 'events', 'transactions', 'budgets', 'notices', 'reports', 'monthly']) assert.deepEqual(body[key], [], key);
  assert.equal(body.finance.balance, 0);
  const result = await call('POST', '/agent/drafts', { request: '분석해 줘' });
  assert.equal(result.status, 422);
  assert.match(result.body.error, /데이터가 부족/);
  assert.equal((await call('GET', '/state')).body.draft, null);
});

const student = { studentNo: '20990001', name: '새학생', department: '학과', dueAmount: 20000, paid: false };

test('학생을 등록, 수정, 삭제하면 회비와 행사 신청에 반영된다', async (t) => {
  const { call } = await start(t, { db: null });
  const { status, body: added } = await call('POST', '/students', student);
  assert.equal(status, 201);
  assert.equal((await call('POST', '/students', student)).status, 409);
  for (const wrong of [{ name: '' }, { studentNo: 'a b!' }, { dueAmount: -1 }, { dueAmount: '1' }, { paid: 'true' }, { paid: true, dueAmount: 0 }, { paid: true, paidAt: '2026-02-30' }]) {
    assert.equal((await call('POST', '/students', { ...student, studentNo: '20990002', ...wrong })).status, 400, JSON.stringify(wrong));
  }
  const edited = await call('PATCH', `/students/${added.id}`, { ...student, name: '바뀐이름', dueAmount: 25000, paid: true, paidAt: '2026-09-01' });
  assert.equal(edited.body.name, '바뀐이름');
  assert.equal((await call('GET', '/state')).body.finance.balance, 25000);

  const { body: event } = await call('POST', '/events', { title: '행사', date: '2999-01-01', place: '강당', capacity: 5 });
  await call('POST', `/events/${event.id}/applicants`, { studentId: added.id });
  assert.equal((await call('DELETE', `/students/${added.id}`)).status, 200);
  const { body } = await call('GET', '/state');
  assert.equal(body.finance.balance, 0);
  assert.deepEqual(body.events[0].applicants, []);
});

test('회비 설정은 미납 학생에게만 적용되고 0원은 납부 처리할 수 없다', async (t) => {
  const { call, store } = await start(t);
  assert.equal((await call('PATCH', '/settings', { semester: '', defaultDue: 40000, applyToUnpaid: true })).status, 200);
  assert.deepEqual(store.read().students.map((s) => s.dueAmount), [30000, 40000]);
  await call('PATCH', '/settings', { semester: '', defaultDue: 0, applyToUnpaid: true });
  assert.equal((await call('PATCH', '/students/s2/dues', { paid: true })).status, 400);
  assert.equal(store.read().students[1].paid, false);
});

test('행사를 수정, 삭제하고 정원을 신청자보다 적게 줄이지 못한다', async (t) => {
  const { call, store } = await start(t);
  const { body: event } = await call('POST', '/events', { title: '행사', date: '2999-01-01', place: '강당', capacity: 5 });
  for (const studentId of ['s1', 's2']) await call('POST', `/events/${event.id}/applicants`, { studentId });
  const values = { title: '새 이름', date: '2999-02-01', place: '체육관', capacity: 1 };
  assert.equal((await call('PATCH', `/events/${event.id}`, values)).status, 409);
  assert.equal((await call('PATCH', `/events/${event.id}`, { ...values, capacity: 2 })).body.applicants.length, 2);
  assert.equal((await call('DELETE', `/events/${event.id}`)).status, 200);
  assert.equal(store.read().events.length, 1);
});

test('예산과 거래를 등록, 수정, 삭제하면 잔액, 그래프, 집행률이 바뀐다', async (t) => {
  const { call } = await start(t, { db: null });
  const state = async () => (await call('GET', '/state')).body;
  const expense = { type: 'expense', category: '홍보비', description: '포스터', amount: 3000, date: '2026-12-01' };
  assert.match((await call('POST', '/transactions', expense)).body.error, /예산 분류를 먼저/);
  const { body: budget } = await call('POST', '/budgets', { category: '홍보비', amount: 10000 });
  assert.equal((await call('POST', '/budgets', { category: '홍보비', amount: 1 })).status, 409);
  await call('POST', '/transactions', { type: 'income', category: '지원금', description: '지원', amount: 50000, date: '2026-11-01' });
  const { body: spent } = await call('POST', '/transactions', expense);
  let now = await state();
  assert.equal(now.finance.balance, 47000);
  assert.deepEqual(now.monthly, [{ month: '2026-11', income: 50000, expense: 0 }, { month: '2026-12', income: 0, expense: 3000 }]);

  assert.equal((await call('DELETE', `/budgets/${budget.id}`)).status, 409);
  await call('PATCH', `/budgets/${budget.id}`, { category: '홍보·디자인비', amount: 10000 });
  await call('PATCH', `/transactions/${spent.id}`, { ...expense, category: '홍보·디자인비', amount: 5000 });
  now = await state();
  assert.equal(now.finance.balance, 45000);
  assert.equal(now.budgetUsage.categories[0].usagePercent, 50);

  await call('DELETE', `/transactions/${spent.id}`);
  assert.equal((await call('DELETE', `/budgets/${budget.id}`)).status, 200);
  assert.equal((await state()).finance.balance, 50000);
});

test('공지를 등록, 수정, 삭제한다', async (t) => {
  const { call, store } = await start(t, { db: null });
  const { body: notice } = await call('POST', '/notices', { title: '공지', content: '내용', pinned: true });
  assert.equal((await call('PATCH', `/notices/${notice.id}`, { title: '수정', content: '내용', pinned: false })).body.title, '수정');
  assert.equal((await call('DELETE', `/notices/${notice.id}`)).status, 200);
  assert.equal(store.read().notices.length, 0);
});

test('다시 실행해도 데이터가 남고, 초기화하면 백업한 뒤 비운다', async (t) => {
  const { call, file } = await start(t, { db: null });
  await call('POST', '/students', student);
  const reopened = createStore(file);
  assert.equal(reopened.read().students[0].name, '새학생');
  const backup = reopened.reset();
  assert.equal(reopened.read().students.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(backup, 'utf8')).students.length, 1);
});
