import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { budgetUsage, duesSummary, financeSummary, hasNoData, missingData, monthlySummary, today } from './finance.js';
import { UserError, requireDate, requireInteger, requireText } from './validate.js';

const INCOME_CATEGORIES = ['지원금', '후원금', '행사수입', '기타'];
const MAX_AMOUNT = 1_000_000_000;
const newId = () => crypto.randomUUID();
const hash = (text) => crypto.createHash('sha256').update(text).digest();

function findOr404(list, match, label) {
  const item = list.find(match);
  if (!item) throw new UserError(`${label}을(를) 찾을 수 없습니다.`, 404);
  return item;
}

function removeById(list, id, label) {
  const item = findOr404(list, (i) => i.id === id, label);
  list.splice(list.indexOf(item), 1);
  return item;
}

function rejectDuplicate(list, key, value, message, selfId) {
  if (list.some((item) => item[key] === value && item.id !== selfId)) throw new UserError(message, 409);
}

// ---------- 입력값 읽기 (등록과 수정에서 함께 사용) ----------
function requireBoolean(value, label) {
  if (typeof value !== 'boolean') throw new UserError(`${label}이(가) 올바르지 않습니다.`);
  return value;
}

// 0원으로 납부 처리한 뒤 금액을 바꾸면 받지 않은 돈이 수입으로 잡히므로 막습니다.
function requirePayable({ paid, dueAmount }) {
  if (paid && dueAmount === 0) throw new UserError('회비 금액을 먼저 설정한 뒤 납부 처리해 주세요.');
}

function readStudent(body) {
  const studentNo = requireText(body.studentNo, '학번', 20);
  if (!/^[0-9A-Za-z-]{4,}$/.test(studentNo)) throw new UserError('학번은 4자 이상의 숫자, 영문, 하이픈(-)으로 입력해 주세요.');
  const paid = requireBoolean(body.paid, '납부 상태');
  const student = {
    studentNo,
    name: requireText(body.name, '이름', 50),
    department: requireText(body.department, '학과', 50),
    dueAmount: requireInteger(body.dueAmount, '회비 금액', MAX_AMOUNT, 0),
    paid,
    paidAt: paid ? requireDate(body.paidAt || today(), '납부일') : null,
  };
  requirePayable(student);
  return student;
}

const readEvent = (body) => ({
  title: requireText(body.title, '행사 이름'),
  date: requireDate(body.date, '행사 날짜'),
  place: requireText(body.place, '장소'),
  capacity: requireInteger(body.capacity, '정원', 10_000),
});

function readTransaction(db, body) {
  const { type, category } = body;
  if (type !== 'income' && type !== 'expense') throw new UserError('수입 또는 지출을 선택해 주세요.');
  const allowed = type === 'income' ? INCOME_CATEGORIES : db.budgets.map((b) => b.category);
  if (!allowed.length) throw new UserError('지출을 등록하려면 예산 분류를 먼저 등록해 주세요.');
  if (!allowed.includes(category)) throw new UserError('분류를 선택해 주세요.');
  return {
    type,
    category,
    description: requireText(body.description, '내용'),
    amount: requireInteger(body.amount, '금액', MAX_AMOUNT),
    date: requireDate(body.date, '거래 날짜'),
  };
}

const readBudget = (body) => ({
  category: requireText(body.category, '예산 분류', 30),
  amount: requireInteger(body.amount, '예산 금액', MAX_AMOUNT, 0),
});

const readNotice = (body) => ({
  title: requireText(body.title, '공지 제목'),
  content: requireText(body.content, '공지 내용', 5000),
  pinned: requireBoolean(body.pinned, '중요 표시'),
});

export function createApp({ store, agent, adminPassword }) {
  const app = express();
  const sessions = new Set();
  const drafts = new Map(); // 승인 전 초안은 메모리에만 있습니다.
  let agentBusy = false;

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use(express.static(path.join(import.meta.dirname, '..', 'public')));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    req.body ??= {};
    next();
  });

  // ---------- 로그인 ----------
  const sessionOf = (req) => /(?:^|;\s*)session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const cookieOptions = { httpOnly: true, sameSite: 'strict' };

  app.post('/api/login', (req, res) => {
    const { password } = req.body;
    if (typeof password !== 'string' || !crypto.timingSafeEqual(hash(password), hash(adminPassword))) {
      throw new UserError('비밀번호가 올바르지 않습니다.', 401);
    }
    const token = newId();
    sessions.add(token);
    res.cookie('session', token, cookieOptions).json({ ok: true });
  });

  // 이 아래의 모든 API는 로그인이 필요합니다.
  app.use('/api', (req, res, next) => {
    if (!sessions.has(sessionOf(req))) throw new UserError('관리자 로그인이 필요합니다.', 401);
    next();
  });

  app.post('/api/logout', (req, res) => {
    sessions.delete(sessionOf(req));
    res.clearCookie('session', cookieOptions).json({ ok: true });
  });

  // ---------- 조회 ----------
  const pendingDraft = () => [...drafts.values()].find((d) => d.status === 'pending') ?? null;

  app.get('/api/state', (req, res) => {
    const db = store.read();
    res.json({
      ...db,
      today: today(),
      incomeCategories: INCOME_CATEGORIES,
      finance: financeSummary(db),
      monthly: monthlySummary(db),
      budgetUsage: budgetUsage(db),
      dues: duesSummary(db),
      draft: pendingDraft(),
      missingData: missingData(db),
      hasNoData: hasNoData(db),
    });
  });

  // ---------- 학생과 회비 ----------
  app.patch('/api/settings', (req, res) => {
    const semester = req.body.semester ? requireText(req.body.semester, '학기', 50) : '';
    const defaultDue = requireInteger(req.body.defaultDue, '1인당 회비', MAX_AMOUNT, 0);
    const applyToUnpaid = requireBoolean(req.body.applyToUnpaid, '적용 여부');
    store.update((db) => {
      Object.assign(db, { semester, defaultDue });
      // 이미 납부한 학생의 금액은 실제로 받은 돈이므로 바꾸지 않습니다.
      if (applyToUnpaid) for (const student of db.students) if (!student.paid) student.dueAmount = defaultDue;
    });
    res.json({ ok: true });
  });

  const DUPLICATE_STUDENT = '이미 등록된 학번입니다.';
  app.post('/api/students', (req, res) => {
    const student = { id: newId(), ...readStudent(req.body) };
    store.update((db) => {
      rejectDuplicate(db.students, 'studentNo', student.studentNo, DUPLICATE_STUDENT);
      db.students.push(student);
    });
    res.status(201).json(student);
  });

  app.patch('/api/students/:id', (req, res) => {
    const values = readStudent(req.body);
    res.json(store.update((db) => {
      const student = findOr404(db.students, (s) => s.id === req.params.id, '학생');
      rejectDuplicate(db.students, 'studentNo', values.studentNo, DUPLICATE_STUDENT, student.id);
      return Object.assign(student, values);
    }));
  });

  app.delete('/api/students/:id', (req, res) => {
    store.update((db) => {
      const { id } = removeById(db.students, req.params.id, '학생');
      for (const event of db.events) event.applicants = event.applicants.filter((a) => a.studentId !== id);
    });
    res.json({ ok: true });
  });

  app.patch('/api/students/:id/dues', (req, res) => {
    const paid = requireBoolean(req.body.paid, '납부 상태');
    res.json(store.update((db) => {
      const student = findOr404(db.students, (s) => s.id === req.params.id, '학생');
      if (student.paid !== paid) {
        student.paid = paid;
        student.paidAt = paid ? today() : null;
        requirePayable(student);
      }
      return student;
    }));
  });

  // ---------- 행사 ----------
  app.post('/api/events', (req, res) => {
    const event = { id: newId(), ...readEvent(req.body), applicants: [] };
    store.update((db) => db.events.push(event));
    res.status(201).json(event);
  });

  app.patch('/api/events/:id', (req, res) => {
    const values = readEvent(req.body);
    res.json(store.update((db) => {
      const event = findOr404(db.events, (e) => e.id === req.params.id, '행사');
      if (values.capacity < event.applicants.length) {
        throw new UserError(`이미 ${event.applicants.length}명이 신청했습니다. 정원을 그보다 적게 줄일 수 없습니다.`, 409);
      }
      return Object.assign(event, values);
    }));
  });

  app.delete('/api/events/:id', (req, res) => {
    store.update((db) => removeById(db.events, req.params.id, '행사'));
    res.json({ ok: true });
  });

  app.post('/api/events/:id/applicants', (req, res) => {
    const event = store.update((db) => {
      const found = findOr404(db.events, (e) => e.id === req.params.id, '행사');
      const student = findOr404(db.students, (s) => s.id === req.body.studentId, '학생');
      if (found.date < today()) throw new UserError('종료된 행사에는 신청할 수 없습니다.', 409);
      if (found.applicants.some((a) => a.studentId === student.id)) throw new UserError('이미 신청한 학생입니다.', 409);
      if (found.applicants.length >= found.capacity) throw new UserError('정원이 가득 찼습니다.', 409);
      found.applicants.push({ studentId: student.id, appliedAt: today() });
      return found;
    });
    res.status(201).json(event);
  });

  app.delete('/api/events/:id/applicants/:studentId', (req, res) => {
    res.json(store.update((db) => {
      const event = findOr404(db.events, (e) => e.id === req.params.id, '행사');
      const applicant = findOr404(event.applicants, (a) => a.studentId === req.params.studentId, '신청자');
      event.applicants = event.applicants.filter((a) => a !== applicant);
      return event;
    }));
  });

  // ---------- 수입·지출 ----------
  app.post('/api/transactions', (req, res) => {
    res.status(201).json(store.update((db) => {
      const transaction = { id: newId(), ...readTransaction(db, req.body) };
      db.transactions.push(transaction);
      return transaction;
    }));
  });

  app.patch('/api/transactions/:id', (req, res) => {
    res.json(store.update((db) => {
      const transaction = findOr404(db.transactions, (t) => t.id === req.params.id, '거래');
      return Object.assign(transaction, readTransaction(db, req.body));
    }));
  });

  app.delete('/api/transactions/:id', (req, res) => {
    store.update((db) => removeById(db.transactions, req.params.id, '거래'));
    res.json({ ok: true });
  });

  // ---------- 예산 ----------
  const DUPLICATE_BUDGET = '이미 등록된 예산 분류입니다.';
  const expensesOf = (db, category) => db.transactions.filter((t) => t.type === 'expense' && t.category === category);

  app.post('/api/budgets', (req, res) => {
    const budget = { id: newId(), ...readBudget(req.body) };
    store.update((db) => {
      rejectDuplicate(db.budgets, 'category', budget.category, DUPLICATE_BUDGET);
      db.budgets.push(budget);
    });
    res.status(201).json(budget);
  });

  app.patch('/api/budgets/:id', (req, res) => {
    const values = readBudget(req.body);
    res.json(store.update((db) => {
      const budget = findOr404(db.budgets, (b) => b.id === req.params.id, '예산');
      rejectDuplicate(db.budgets, 'category', values.category, DUPLICATE_BUDGET, budget.id);
      // 분류 이름을 바꾸면 이미 등록한 지출도 같은 이름으로 따라갑니다.
      for (const expense of expensesOf(db, budget.category)) expense.category = values.category;
      return Object.assign(budget, values);
    }));
  });

  app.delete('/api/budgets/:id', (req, res) => {
    store.update((db) => {
      const { category } = removeById(db.budgets, req.params.id, '예산');
      const count = expensesOf(db, category).length;
      if (count) throw new UserError(`이 분류로 등록한 지출이 ${count}건 있어 삭제할 수 없습니다. 지출을 먼저 수정하거나 삭제해 주세요.`, 409);
    });
    res.json({ ok: true });
  });

  // ---------- 공지사항 ----------
  app.post('/api/notices', (req, res) => {
    const notice = { id: newId(), ...readNotice(req.body), date: today() };
    store.update((db) => db.notices.push(notice));
    res.status(201).json(notice);
  });

  app.patch('/api/notices/:id', (req, res) => {
    const values = readNotice(req.body);
    res.json(store.update((db) => Object.assign(findOr404(db.notices, (n) => n.id === req.params.id, '공지'), values)));
  });

  app.delete('/api/notices/:id', (req, res) => {
    store.update((db) => removeById(db.notices, req.params.id, '공지'));
    res.json({ ok: true });
  });

  // ---------- AI Agent와 승인 ----------
  app.post('/api/agent/drafts', async (req, res) => {
    const request = requireText(req.body.request, '요청 내용', 1000);
    if (agentBusy) throw new UserError('Agent가 이미 분석하고 있습니다.', 409);
    if (pendingDraft()) throw new UserError('기존 초안을 먼저 승인하거나 반려해 주세요.', 409);
    agentBusy = true;
    try {
      const result = await agent.run({ request, db: store.read() });
      const draft = { id: newId(), status: 'pending', request, createdAt: new Date().toISOString(), ...result };
      drafts.set(draft.id, draft);
      res.status(201).json(draft);
    } finally {
      agentBusy = false;
    }
  });

  function requirePending(id) {
    const draft = drafts.get(id);
    if (!draft) throw new UserError('초안을 찾을 수 없습니다. 서버가 다시 시작되었다면 새로 만들어 주세요.', 404);
    if (draft.status !== 'pending') throw new UserError('이미 처리된 초안입니다.', 409);
    return draft;
  }

  // 보고서가 파일에 저장되는 유일한 위치입니다.
  app.post('/api/agent/drafts/:id/approve', (req, res) => {
    const draft = requirePending(req.params.id);
    const report = {
      id: draft.id,
      title: requireText(req.body.title, '보고서 제목'),
      content: requireText(req.body.content, '보고서 내용', 20_000),
      mode: draft.mode,
      createdAt: draft.createdAt,
      approvedAt: new Date().toISOString(),
    };
    store.update((db) => db.reports.push(report));
    drafts.set(draft.id, { id: draft.id, status: 'approved' });
    res.status(201).json(report);
  });

  app.post('/api/agent/drafts/:id/reject', (req, res) => {
    const draft = requirePending(req.params.id);
    drafts.set(draft.id, { id: draft.id, status: 'rejected' }); // 내용은 폐기
    res.json({ ok: true });
  });

  // ---------- 오류 처리 ----------
  app.use('/api', () => {
    throw new UserError('없는 주소입니다.', 404);
  });
  app.use((error, req, res, next) => {
    if (error instanceof UserError) return res.status(error.status).json({ error: error.message });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: '요청 형식이 올바르지 않습니다.' });
    console.error(error);
    res.status(500).json({ error: '서버에서 문제가 발생했습니다.' });
  });
  return app;
}
