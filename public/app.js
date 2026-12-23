// ---------- 공통 도구 ----------
const root = document.querySelector('#root');
const toastBox = document.querySelector('#toast');
const tooltip = document.querySelector('#tooltip');
let state = null;
const duesFilter = { text: '', status: 'all' };
let transactionType = 'expense';
let agentRunning = false;
let editing = null; // 수정 중인 항목 { kind, id }

// 화면 요소를 만듭니다. 글자는 항상 텍스트로 넣어 스크립트가 실행되지 않습니다.
function h(tag, props = {}, ...children) {
  return build(document.createElement(tag), props, children);
}
function svg(tag, props = {}, ...children) {
  return build(document.createElementNS('http://www.w3.org/2000/svg', tag), props, children);
}
function build(element, props, children) {
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key === 'value') element.value = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}

const won = (amount) => `${amount.toLocaleString('ko-KR')}원`;
const rate = (value) => (value === null ? '예산 없음' : `${value}%`);
const totalRate = (usage) => (usage.categories.length ? rate(usage.usagePercent) : '0%');
const byDateDesc = (a, b) => b.date.localeCompare(a.date);

let toastTimer;
function toast(message, isError = false) {
  toastBox.textContent = message;
  toastBox.className = isError ? 'show error' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBox.className = ''; }, 3500);
}

async function api(method, url, body) {
  let response;
  try {
    response = await fetch(`/api${url}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('서버에 연결할 수 없습니다. 서버가 실행 중인지 확인해 주세요.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && state) {
      state = null;
      renderLogin();
    }
    throw new Error(data.error ?? '요청을 처리하지 못했습니다.');
  }
  return data;
}

// 변경 요청 → 최신 데이터 다시 조회 → 화면 갱신
async function change(method, url, body, message) {
  try {
    await api(method, url, body);
    state = await api('GET', '/state');
    editing = null;
    render();
    toast(message);
  } catch (error) {
    toast(error.message, true);
  }
}

function field(label, control) {
  return h('label', {}, label, control);
}
function options(items, selected) {
  return items.map(([value, text]) => h('option', { value, selected: value === selected }, text));
}
function card(title, ...children) {
  return h('section', { class: 'card' }, title && h('h2', {}, title), ...children);
}
function stat(label, value, note) {
  return h('div', { class: 'card stat' }, h('span', { class: 'muted' }, label), h('strong', { class: 'num' }, value), h('span', { class: 'muted' }, note));
}
function table(headers, rows, empty = '표시할 내용이 없습니다.') {
  if (!rows.length) return h('p', { class: 'muted' }, empty);
  const cls = (i) => (headers[i].startsWith('>') ? 'right num' : null);
  return h('div', { class: 'table' }, h('table', {},
    h('thead', {}, h('tr', {}, headers.map((text, i) => h('th', { class: cls(i), scope: 'col' }, text.replace('>', ''))))),
    h('tbody', {}, rows.map((row) => h('tr', {}, row.map((cell, i) => h('td', { class: cls(i) }, cell)))))));
}
function submit(handler) {
  return async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type=submit]');
    const values = Object.fromEntries(new FormData(event.currentTarget));
    button.disabled = true;
    try { await handler(values); } finally { button.disabled = false; }
  };
}

// ---------- 등록·수정·삭제 ----------
const editingItem = (kind, list) => (editing?.kind === kind ? list.find((item) => item.id === editing.id) : null) ?? null;

// 같은 입력 칸을 등록과 수정에 함께 사용합니다. fields는 수정할 항목(없으면 null)을 받습니다.
function editorCard(kind, { name, list, url, fields, toBody, note }) {
  const item = editingItem(kind, list);
  return h('section', { class: 'card', 'data-editor': kind },
    h('h2', {}, `${name} ${item ? '수정' : '등록'}`),
    h('form', {
      class: 'form',
      onsubmit: submit((v) => change(item ? 'PATCH' : 'POST', item ? `${url}/${item.id}` : url, toBody(v), `${name} 정보를 ${item ? '수정' : '등록'}했습니다.`)),
    },
      ...fields(item),
      h('button', { type: 'submit' }, item ? '수정 저장' : '등록'),
      item && h('button', { type: 'button', class: 'secondary', onclick: () => { editing = null; render(); } }, '수정 취소')),
    note && h('p', { class: 'muted' }, note));
}
function startEdit(kind, id) {
  editing = { kind, id };
  render();
  const editor = root.querySelector(`[data-editor=${kind}]`);
  editor.scrollIntoView({ block: 'center' });
  editor.querySelector('input, select').focus();
}
function editButtons(kind, id, url, label, warning) {
  return [
    h('button', { class: 'small secondary', 'aria-label': `${label} 수정`, onclick: () => startEdit(kind, id) }, '수정'),
    h('button', {
      class: 'small danger',
      'aria-label': `${label} 삭제`,
      onclick: () => confirm([`'${label}'을(를) 삭제할까요?`, warning, '삭제하면 되돌릴 수 없습니다.'].filter(Boolean).join('\n')) && change('DELETE', `${url}/${id}`, null, '삭제했습니다.'),
    }, '삭제'),
  ];
}
function check(label, name, checked) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked }), label);
}

// ---------- 차트 ----------
function monthlyChart(months) {
  if (!months.length) return h('p', { class: 'muted' }, '등록된 수입·지출이 없습니다. 납부나 거래를 등록하면 그래프가 표시됩니다.');
  const W = 560, H = 240, left = 58, bottom = 28, top = 12;
  const max = Math.max(...months.flatMap((m) => [m.income, m.expense]), 1);
  const power = 10 ** Math.floor(Math.log10(max / 4));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n * 4 >= max);
  const y = (value) => H - bottom - (value / (step * 4)) * (H - bottom - top);
  const slot = (W - left) / months.length;
  const barWidth = Math.min(24, slot / 3);
  const labelEvery = Math.ceil(months.length / 12); // 달이 많으면 글자가 겹치지 않게 건너뜀
  const axis = (value) => (value === 0 ? '0' : step * 4 < 10000 ? value.toLocaleString('ko-KR') : `${(value / 10000).toLocaleString('ko-KR')}만`);

  const bar = (x, value, name) => {
    const height = H - bottom - y(value);
    const r = Math.min(4, height, barWidth / 2);
    return svg('path', { class: name, d: `M${x} ${y(0)}v${-(height - r)}q0 ${-r} ${r} ${-r}h${barWidth - 2 * r}q${r} 0 ${r} ${r}v${height - r}z` });
  };
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': '월별 수입과 지출 막대 차트' },
    [0, 1, 2, 3, 4].map((i) => [
      svg('line', { class: 'grid', x1: left, x2: W, y1: y(i * step), y2: y(i * step) }),
      svg('text', { x: left - 8, y: y(i * step) + 4, 'text-anchor': 'end' }, axis(i * step)),
    ]).flat(),
    months.map((m, i) => {
      const center = left + slot * (i + 0.5);
      const label = `${Number(m.month.slice(5))}월`;
      const text = `${m.month.slice(0, 4)}년 ${label}\n수입 ${won(m.income)}\n지출 ${won(m.expense)}`;
      const show = (event) => {
        const box = event.currentTarget.getBoundingClientRect();
        tooltip.textContent = text;
        tooltip.hidden = false;
        const x = Math.min(box.left + box.width / 2, innerWidth - tooltip.offsetWidth - 8);
        tooltip.style.left = `${Math.max(8, x)}px`;
        tooltip.style.top = `${Math.max(8, box.top)}px`;
      };
      const hide = () => { tooltip.hidden = true; };
      return [
        bar(center - barWidth - 1, m.income, 'income'),
        bar(center + 1, m.expense, 'expense'),
        svg('text', { x: center, y: H - 8, 'text-anchor': 'middle' }, i % labelEvery ? '' : label),
        svg('rect', { class: 'hit', x: left + slot * i, y: top, width: slot, height: H - bottom - top, tabindex: 0, role: 'img', 'aria-label': text.replaceAll('\n', ', '), onmouseenter: show, onmouseleave: hide, onfocus: show, onblur: hide }),
      ];
    }).flat());

  return h('div', { class: 'chart' },
    h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'income' }), '수입'), h('span', {}, h('i', { class: 'expense' }), '지출')),
    chart,
    h('details', {}, h('summary', { class: 'muted' }, '표로 보기'),
      table(['월', '>수입', '>지출'], months.map((m) => [m.month, won(m.income), won(m.expense)]))));
}

function budgetChart() {
  return h('div', { class: 'card' },
    h('h2', {}, '분류별 예산 집행'),
    !state.budgetUsage.categories.length && h('p', { class: 'muted' }, '등록된 예산이 없습니다.'),
    state.budgetUsage.categories.map((c) => {
      const fill = h('div');
      fill.style.width = `${c.overBudget ? 100 : Math.min(c.usagePercent ?? 0, 100)}%`;
      return h('div', { class: 'meter' },
        h('div', { class: 'row between' }, h('strong', {}, c.category),
          h('span', { class: `badge ${c.overBudget ? 'bad' : 'gray'}` }, c.overBudget ? `⚠ 예산 초과${c.usagePercent === null ? '' : ` ${c.usagePercent}%`}` : rate(c.usagePercent))),
        h('div', { class: `track${c.overBudget ? ' over' : ''}` }, fill),
        h('span', { class: 'muted num' }, `지출 ${won(c.spent)} / 예산 ${won(c.budget)}`));
    }));
}

// ---------- 화면 ----------
function dashboardPage() {
  const { finance, dues, budgetUsage } = state;
  const pinned = state.notices.filter((n) => n.pinned).sort(byDateDesc);
  const upcoming = state.events.filter((e) => e.date >= state.today).sort((a, b) => a.date.localeCompare(b.date));
  return [
    h('div', { class: 'cards' },
      stat('현재 잔액', won(finance.balance), `수입 ${won(finance.totalIncome)}`),
      stat('회비 납부율', `${dues.paidPercent ?? 0}%`, `미납 ${dues.unpaidCount}명`),
      stat('예정 행사', `${upcoming.length}개`, upcoming[0] ? `다음: ${upcoming[0].title}` : '등록된 일정 없음'),
      stat('예산 집행률', totalRate(budgetUsage), `지출 ${won(budgetUsage.totalSpent)}`)),
    h('div', { class: 'columns' },
      card('월별 수입·지출', monthlyChart(state.monthly)),
      budgetChart()),
    h('div', { class: 'columns' },
      card('다가오는 행사', upcoming.length
        ? h('ul', { class: 'list' }, upcoming.map((e) => h('li', { class: 'row between' }, h('span', {}, e.title, h('br'), h('span', { class: 'muted' }, `${e.date} · ${e.place}`)), h('span', { class: 'badge' }, `${e.applicants.length}/${e.capacity}명`))))
        : h('p', { class: 'muted' }, '예정된 행사가 없습니다.')),
      card('중요 공지', pinned.length
        ? h('ul', { class: 'list' }, pinned.map((n) => h('li', {}, h('a', { href: '#notices' }, n.title), h('br'), h('span', { class: 'muted' }, n.date))))
        : h('p', { class: 'muted' }, '등록된 중요 공지가 없습니다.'))),
  ];
}

function duesPage() {
  const { dues } = state;
  const result = h('div');
  const draw = () => {
    const text = duesFilter.text.trim();
    const students = state.students.filter((s) =>
      (duesFilter.status === 'all' || s.paid === (duesFilter.status === 'paid')) &&
      `${s.name} ${s.studentNo} ${s.department}`.includes(text));
    result.replaceChildren(table(['이름', '학번', '학과', '>회비', '상태', '납부일', '관리'], students.map((s) => [
      s.name, s.studentNo, s.department, won(s.dueAmount),
      h('span', { class: `badge ${s.paid ? 'ok' : 'bad'}` }, s.paid ? '납부' : '미납'),
      s.paidAt ?? '-',
      h('div', { class: 'actions' }, h('button', {
        class: `small${s.paid ? ' secondary' : ''}`,
        'aria-label': `${s.name} ${s.paid ? '납부 취소' : '납부 처리'}`,
        onclick: () => {
          if (s.paid && !confirm(`${s.name} 학생의 납부를 취소할까요?`)) return;
          change('PATCH', `/students/${s.id}/dues`, { paid: !s.paid }, `${s.name} 학생을 ${s.paid ? '미납' : '납부'} 상태로 변경했습니다.`);
        },
      }, s.paid ? '납부 취소' : '납부 처리'),
      editButtons('student', s.id, '/students', `${s.name} 학생`, `행사 신청 기록도 함께 삭제됩니다.${s.paid ? ` 납부한 회비 ${won(s.dueAmount)}이 수입과 잔액에서 빠집니다.` : ''}`)),
    ]), state.students.length ? '조건에 맞는 학생이 없습니다.' : '등록된 학생이 없습니다. 위에서 학생을 등록해 주세요.'));
  };
  draw();
  return [
    h('div', { class: 'cards' },
      stat('납부율', `${dues.paidPercent ?? 0}%`, `전체 ${dues.totalCount}명`),
      stat('납부', `${dues.paidCount}명`, won(dues.paidAmount)),
      stat('미납', `${dues.unpaidCount}명`, won(dues.unpaidAmount))),
    card('회비 설정', h('form', {
      class: 'form',
      onsubmit: submit((v) => change('PATCH', '/settings', { semester: v.semester.trim(), defaultDue: Number(v.defaultDue), applyToUnpaid: Boolean(v.applyToUnpaid) }, '회비 설정을 저장했습니다.')),
    },
      field('학기 (선택)', h('input', { name: 'semester', maxlength: 50, placeholder: '예: 2027학년도 1학기', value: state.semester })),
      field('1인당 회비(원)', h('input', { name: 'defaultDue', type: 'number', min: 0, max: 1000000000, step: 1, required: true, value: state.defaultDue })),
      check('미납 학생에게도 적용', 'applyToUnpaid', false),
      h('button', { type: 'submit' }, '설정 저장')),
      h('p', { class: 'muted' }, '1인당 회비는 학생을 등록할 때 기본값으로 쓰입니다. 이미 납부한 학생의 금액은 바뀌지 않습니다.')),
    editorCard('student', {
      name: '학생',
      list: state.students,
      url: '/students',
      toBody: (v) => ({ ...v, dueAmount: Number(v.dueAmount), paid: v.paid === 'true' }),
      fields: (s) => [
        field('이름', h('input', { name: 'name', required: true, maxlength: 50, value: s?.name })),
        field('학번', h('input', { name: 'studentNo', required: true, minlength: 4, maxlength: 20, value: s?.studentNo })),
        field('학과', h('input', { name: 'department', required: true, maxlength: 50, value: s?.department })),
        field('회비(원)', h('input', { name: 'dueAmount', type: 'number', min: 0, max: 1000000000, step: 1, required: true, value: s?.dueAmount ?? state.defaultDue })),
        field('납부 상태', h('select', { name: 'paid' }, options([['false', '미납'], ['true', '납부']], String(s?.paid ?? false)))),
        field('납부일', h('input', { name: 'paidAt', type: 'date', max: state.today, value: s?.paidAt ?? state.today })),
      ],
      note: '납부일은 납부 상태가 "납부"일 때만 저장됩니다.',
    }),
    card('납부 명단',
      h('div', { class: 'row filters' },
        field('검색', h('input', { type: 'search', placeholder: '이름, 학번, 학과', value: duesFilter.text, oninput: (e) => { duesFilter.text = e.target.value; draw(); } })),
        field('납부 상태', h('select', { onchange: (e) => { duesFilter.status = e.target.value; draw(); } }, options([['all', '전체'], ['paid', '납부'], ['unpaid', '미납']], duesFilter.status)))),
      result),
  ];
}

function eventsPage() {
  const students = new Map(state.students.map((s) => [s.id, s]));
  const events = [...state.events].sort((a, b) => {
    const pastA = a.date < state.today, pastB = b.date < state.today;
    return pastA - pastB || a.date.localeCompare(b.date);
  });
  return [
    editorCard('event', {
      name: '행사',
      list: state.events,
      url: '/events',
      toBody: (v) => ({ ...v, capacity: Number(v.capacity) }),
      fields: (e) => [
        field('행사 이름', h('input', { name: 'title', required: true, maxlength: 100, value: e?.title })),
        field('날짜', h('input', { name: 'date', type: 'date', required: true, min: e ? null : state.today, value: e?.date })),
        field('장소', h('input', { name: 'place', required: true, maxlength: 100, value: e?.place })),
        field('정원', h('input', { name: 'capacity', type: 'number', min: Math.max(1, e?.applicants.length ?? 1), max: 10000, step: 1, required: true, value: e?.capacity })),
      ],
    }),
    !events.length && card('', h('p', { class: 'muted' }, '등록된 행사가 없습니다. 위에서 행사를 등록해 주세요.')),
    h('div', { class: 'columns' }, events.map((event) => {
      const past = event.date < state.today;
      const full = event.applicants.length >= event.capacity;
      const applied = new Set(event.applicants.map((a) => a.studentId));
      const available = state.students.filter((s) => !applied.has(s.id));
      return h('section', { class: 'card' },
        h('div', { class: 'row between' }, h('h2', {}, event.title), h('span', { class: `badge ${past ? 'gray' : full ? 'bad' : 'ok'}` }, past ? '종료' : full ? '마감' : '신청 가능')),
        h('p', { class: 'muted' }, `${event.date} · ${event.place}`),
        h('strong', {}, `신청 ${event.applicants.length}명 / 정원 ${event.capacity}명`),
        !state.students.length && h('p', { class: 'muted' }, '신청자를 추가하려면 학생회비 화면에서 학생을 먼저 등록해 주세요.'),
        !past && !full && available.length > 0 && h('form', {
          class: 'row',
          onsubmit: submit((v) => change('POST', `/events/${event.id}/applicants`, v, '신청자를 추가했습니다.')),
        },
          h('select', { name: 'studentId', required: true, 'aria-label': `${event.title} 신청 학생` }, h('option', { value: '' }, '학생 선택'), options(available.map((s) => [s.id, `${s.name} (${s.studentNo})`]))),
          h('button', { type: 'submit' }, '신청자 추가')),
        h('details', { 'data-key': event.id }, h('summary', {}, '신청자 명단'),
          event.applicants.length
            ? h('ul', { class: 'list' }, event.applicants.map((a) => {
              const s = students.get(a.studentId);
              return h('li', { class: 'row between' }, h('span', {}, `${s.name} `, h('span', { class: 'muted' }, s.department)),
                !past && h('button', {
                  class: 'small secondary',
                  'aria-label': `${s.name} 신청 취소`,
                  onclick: () => confirm(`${s.name} 학생의 신청을 취소할까요?`) && change('DELETE', `/events/${event.id}/applicants/${s.id}`, null, '신청을 취소했습니다.'),
                }, '취소'));
            }))
            : h('p', { class: 'muted' }, '아직 신청자가 없습니다.')),
        h('div', { class: 'actions' }, editButtons('event', event.id, '/events', event.title, event.applicants.length ? `신청자 ${event.applicants.length}명의 신청 기록도 함께 삭제됩니다.` : '')));
    })),
  ].filter(Boolean);
}

function budgetPage() {
  const { finance } = state;
  const categoriesOf = (type) => (type === 'income' ? state.incomeCategories : state.budgets.map((b) => b.category));
  const transactionFields = (t) => {
    const category = h('select', { name: 'category', required: true });
    const drawCategories = (type) => {
      const names = categoriesOf(type);
      category.replaceChildren(...options(names.length ? names.map((c) => [c, c]) : [['', '예산 분류를 먼저 등록하세요']], t?.category));
    };
    const type = t?.type ?? transactionType;
    drawCategories(type);
    return [
      field('구분', h('select', { name: 'type', onchange: (e) => { if (!t) transactionType = e.target.value; drawCategories(e.target.value); } }, options([['expense', '지출'], ['income', '수입']], type))),
      field('분류', category),
      field('내용', h('input', { name: 'description', required: true, maxlength: 100, value: t?.description })),
      field('금액(원)', h('input', { name: 'amount', type: 'number', min: 1, max: 1000000000, step: 1, required: true, value: t?.amount })),
      field('날짜', h('input', { name: 'date', type: 'date', required: true, value: t?.date ?? state.today })),
    ];
  };
  return [
    h('div', { class: 'cards' },
      stat('총수입', won(finance.totalIncome), `회비 ${won(finance.duesIncome)} 포함`),
      stat('총지출', won(finance.totalExpense), `예산 ${won(state.budgetUsage.totalBudget)}`),
      stat('잔액', won(finance.balance), '총수입 − 총지출')),
    card('예산 목록', table(['분류', '>예산', '>지출', '>남은 금액', '관리'], state.budgets.map((b) => {
      const usage = state.budgetUsage.categories.find((c) => c.category === b.category);
      return [b.category, won(b.amount), won(usage.spent), won(usage.remaining), h('div', { class: 'actions' }, editButtons('budget', b.id, '/budgets', b.category))];
    }), '등록된 예산이 없습니다. 아래에서 행사비, 홍보비 같은 분류와 금액을 등록해 주세요.')),
    editorCard('budget', {
      name: '예산',
      list: state.budgets,
      url: '/budgets',
      toBody: (v) => ({ ...v, amount: Number(v.amount) }),
      fields: (b) => [
        field('예산 분류', h('input', { name: 'category', required: true, maxlength: 30, placeholder: '예: 행사비', value: b?.category })),
        field('예산 금액(원)', h('input', { name: 'amount', type: 'number', min: 0, max: 1000000000, step: 1, required: true, value: b?.amount })),
      ],
    }),
    editorCard('transaction', {
      name: '수입·지출',
      list: state.transactions,
      url: '/transactions',
      toBody: (v) => ({ ...v, amount: Number(v.amount) }),
      fields: transactionFields,
      note: '지출은 등록한 예산 분류 중에서 고릅니다. 학생회비는 학생회비 화면의 납부 기록에서 자동으로 합산됩니다.',
    }),
    h('div', { class: 'columns' }, budgetChart(), card('월별 수입·지출', monthlyChart(state.monthly))),
    card('거래 내역', table(['날짜', '구분', '분류', '내용', '>금액', '관리'], [...state.transactions].sort(byDateDesc).map((t) => [
      t.date, h('span', { class: `badge ${t.type === 'income' ? '' : 'ok'}` }, t.type === 'income' ? '수입' : '지출'), t.category, t.description, `${t.type === 'income' ? '+' : '−'}${won(t.amount)}`,
      h('div', { class: 'actions' }, editButtons('transaction', t.id, '/transactions', t.description)),
    ]), '등록된 거래가 없습니다.')),
  ];
}

function noticesPage() {
  const notices = [...state.notices].sort((a, b) => b.pinned - a.pinned || byDateDesc(a, b));
  return [
    editorCard('notice', {
      name: '공지',
      list: state.notices,
      url: '/notices',
      toBody: (v) => ({ ...v, pinned: Boolean(v.pinned) }),
      fields: (n) => [
        h('label', { class: 'wide' }, '제목', h('input', { name: 'title', required: true, maxlength: 100, value: n?.title })),
        h('label', { class: 'wide' }, '내용', h('textarea', { name: 'content', rows: 4, required: true, maxlength: 5000, value: n?.content })),
        check('중요 공지로 표시', 'pinned', n?.pinned),
      ],
    }),
    card('', notices.length
      ? h('ul', { class: 'list' }, notices.map((n) => h('li', {}, h('details', { 'data-key': n.id },
        h('summary', {}, n.pinned && h('span', { class: 'badge' }, '중요'), n.pinned && ' ', h('strong', {}, n.title), ' ', h('span', { class: 'muted' }, n.date)),
        h('p', { class: 'pre' }, n.content),
        h('div', { class: 'actions' }, editButtons('notice', n.id, '/notices', n.title))))))
      : h('p', { class: 'muted' }, '등록된 공지가 없습니다.')),
  ];
}

function agentPage() {
  const { draft } = state;
  const reports = [...state.reports].reverse();
  const locked = Boolean(draft) || agentRunning || state.hasNoData;
  return [
    card('Agent에게 요청',
      !draft && state.missingData.length > 0 && h('p', { class: 'notice' }, state.hasNoData
        ? '분석할 데이터가 부족합니다. 학생, 행사, 예산, 수입·지출 중 하나 이상을 먼저 등록해 주세요.'
        : `아직 등록되지 않은 데이터가 있습니다: ${state.missingData.join(', ')}. 이 항목은 "데이터 부족"으로 표시됩니다.`),
      h('form', { class: 'stack', onsubmit: submit(runAgent) },
        field('요청 내용', h('textarea', { name: 'request', rows: 3, maxlength: 1000, required: true, disabled: locked }, draft?.request ?? '이번 학기 예산을 분석하고 결산 보고서를 작성해 줘.')),
        h('div', { class: 'row' },
          h('button', { type: 'submit', disabled: locked }, agentRunning ? '분석 중…' : '분석 시작'),
          h('span', { class: 'muted' }, draft ? '아래 초안을 승인하거나 반려하면 새로 요청할 수 있습니다.' : 'AI에는 인원과 금액의 집계 결과만 전달됩니다. 요청 내용에도 개인정보를 적지 마세요.')))),
    draft && draftCard(draft),
    card(`저장된 보고서 (${reports.length})`, reports.length
      ? h('ul', { class: 'list' }, reports.map((r) => h('li', {}, h('details', { 'data-key': r.id },
        h('summary', {}, h('strong', {}, r.title), ' ', h('span', { class: 'muted' }, `${new Date(r.approvedAt).toLocaleString('ko-KR')} 승인 · ${r.mode === 'gemini' ? 'Gemini' : '기본 분석'}`)),
        h('p', { class: 'pre' }, r.content)))))
      : h('p', { class: 'muted' }, '아직 승인된 보고서가 없습니다.')),
  ].filter(Boolean);
}

async function runAgent({ request }) {
  agentRunning = true;
  render();
  try {
    await api('POST', '/agent/drafts', { request });
    toast('초안이 준비되었습니다. 내용을 확인해 주세요.');
  } catch (error) {
    toast(error.message, true);
  }
  agentRunning = false;
  if (!state) return;
  try { state = await api('GET', '/state'); } catch (error) { toast(error.message, true); }
  if (state) render();
}

function draftCard(draft) {
  // 다른 화면에 다녀와도 수정한 내용이 남도록 초안에 바로 반영합니다.
  const keep = (key) => (event) => { edits[draft.id] = { ...edits[draft.id], [key]: event.target.value }; };
  const current = { title: draft.title, content: draft.content, ...edits[draft.id] };
  return h('section', { class: 'card' },
    h('div', { class: 'row between' }, h('h2', {}, '보고서 초안'), h('div', { class: 'row' },
      h('span', { class: `badge ${draft.mode === 'gemini' ? '' : 'ok'}` }, draft.mode === 'gemini' ? 'Gemini' : '기본 분석'),
      h('span', { class: 'badge gray' }, '승인 대기 · 저장 안 됨'))),
    draft.notice && h('p', { class: 'notice demo' }, draft.mode === 'gemini' ? draft.notice : `${draft.notice} 정해진 결산 형식으로 작성되며 세부 요청은 반영되지 않습니다.`),
    draft.missing.length > 0 && h('p', { class: 'notice' }, `데이터가 부족하여 분석하지 못한 항목: ${draft.missing.join(', ')}`),
    draft.analysis && h('div', {}, h('h3', {}, '분석 결과'), h('p', { class: 'pre' }, draft.analysis)),
    h('div', {}, h('h3', {}, `사용한 도구 (${draft.toolLog.length})`), h('ul', { class: 'list' }, draft.toolLog.map((t) => h('li', {}, h('details', {},
      h('summary', {}, t.label, ' ', h('span', { class: 'muted' }, t.name)),
      h('pre', { class: 'tool-result', tabindex: 0 }, JSON.stringify({ 입력: t.args, 결과: t.result }, null, 2))))))),
    field('보고서 제목', h('input', { maxlength: 100, value: current.title, oninput: keep('title') })),
    field('보고서 내용', h('textarea', { rows: 20, maxlength: 20000, value: current.content, oninput: keep('content') })),
    h('p', { class: 'muted' }, '금액이 위의 도구 결과와 같은지 확인한 뒤 승인해 주세요.'),
    h('div', { class: 'row' },
      h('button', {
        onclick: () => {
          const { title, content } = { title: draft.title, content: draft.content, ...edits[draft.id] };
          change('POST', `/agent/drafts/${draft.id}/approve`, { title, content }, '보고서를 승인하고 저장했습니다.');
        },
      }, '승인 및 저장'),
      h('button', {
        class: 'secondary',
        onclick: () => confirm('초안을 반려할까요? 초안은 저장되지 않고 사라집니다.') && change('POST', `/agent/drafts/${draft.id}/reject`, {}, '초안을 반려했습니다.'),
      }, '반려')));
}
const edits = {};

const pages = {
  dashboard: ['대시보드', '학생회 운영 현황을 한눈에 확인합니다.', dashboardPage],
  dues: ['학생회비', '학생 정보와 회비 납부 상태를 관리합니다.', duesPage],
  events: ['행사', '행사를 등록하고 신청자를 관리합니다.', eventsPage],
  budget: ['예산', '수입과 지출을 등록하고 예산 집행을 확인합니다.', budgetPage],
  notices: ['공지사항', '학생회 공지를 등록하고 확인합니다.', noticesPage],
  agent: ['AI Agent', '예산을 분석하고 보고서 초안을 만듭니다. 승인한 보고서만 저장됩니다.', agentPage],
};
const currentPage = () => (Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard');

function render() {
  const key = currentPage();
  const [title, description, page] = pages[key];
  // 다시 그려도 펼쳐 둔 목록은 유지합니다.
  const opened = new Set([...root.querySelectorAll('details[open][data-key]')].map((d) => d.dataset.key));
  tooltip.hidden = true;
  document.title = `${title} | Campus ON`;
  root.replaceChildren(h('div', { class: 'layout' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, 'Campus ', h('span', {}, 'ON')),
      h('nav', { 'aria-label': '주 메뉴' }, Object.entries(pages).map(([id, [name]]) => h('a', { href: `#${id}`, 'aria-current': id === key && 'page' }, name))),
      h('button', { class: 'logout', onclick: logout }, '로그아웃')),
    h('main', { tabindex: -1 },
      h('header', { class: 'page-head' }, h('h1', {}, title), h('p', { class: 'muted' }, [description, state.semester].filter(Boolean).join(' · '))),
      ...page())));
  for (const details of root.querySelectorAll('details[data-key]')) details.open = opened.has(details.dataset.key);
}

function renderLogin() {
  tooltip.hidden = true;
  document.title = '로그인 | Campus ON';
  root.replaceChildren(h('div', { class: 'login' }, h('form', {
    onsubmit: submit(async ({ password }) => {
      try {
        await api('POST', '/login', { password });
        state = await api('GET', '/state');
        render();
      } catch (error) {
        toast(error.message, true);
      }
    }),
  },
    h('div', { class: 'brand' }, 'Campus ', h('span', {}, 'ON')),
    h('p', { class: 'muted' }, '학생회 통합 관리'),
    field('관리자 비밀번호', h('input', { name: 'password', type: 'password', required: true, autofocus: true, autocomplete: 'current-password' })),
    h('button', { type: 'submit' }, '로그인'))));
}

async function logout() {
  try {
    await api('POST', '/logout');
    state = null;
    renderLogin();
  } catch (error) {
    toast(error.message, true);
  }
}

addEventListener('hashchange', () => {
  if (!state) return;
  editing = null;
  render();
  scrollTo(0, 0);
  root.querySelector('main').focus();
});

// 이미 로그인되어 있으면 바로 화면을 열고, 아니면 로그인 화면을 보여 줍니다.
try {
  state = await api('GET', '/state');
  render();
} catch {
  renderLogin();
}
