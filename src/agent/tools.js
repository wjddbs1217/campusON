import { budgetUsage, duesSummary, eventSummary, financeSummary } from '../finance.js';
import { isDate } from '../validate.js';

// Agent가 쓸 수 있는 도구 목록입니다. 모두 읽기 전용이며 저장 도구는 없습니다.
// 학생 이름과 학번은 반환하지 않고 집계값만 반환합니다.
// count: 조회된 기록의 수. 0이면 AI에 데이터가 부족하다고 알려 줍니다.

// 관리자가 쓴 글에 등록된 학생의 이름이나 학번이 있으면 가립니다.
export function maskStudents(db, text) {
  const names = db.students.map((s) => s.name).filter((name) => name.length > 1);
  const secrets = [...db.students.map((s) => s.studentNo), ...names].sort((a, b) => b.length - a.length);
  return secrets.reduce((masked, secret) => masked.replaceAll(secret, '[학생]'), text);
}

const noParameters = { type: 'object', properties: {} };

const tools = {
  get_finance_summary: {
    label: '수입·지출·잔액 계산',
    description: '수입, 지출, 잔액과 분류별 합계를 계산한다. 기간을 생략하면 전체 기간을 계산한다.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '시작일 YYYY-MM-DD (선택)' },
        to: { type: 'string', description: '종료일 YYYY-MM-DD (선택)' },
      },
    },
    run(db, { from, to } = {}) {
      for (const date of [from, to]) {
        if (date && !isDate(date)) return { error: '날짜는 YYYY-MM-DD 형식이어야 합니다.' };
      }
      return financeSummary(db, { from: from || undefined, to: to || undefined });
    },
    count: (result) => result.recordCount,
  },
  get_budget_usage: {
    label: '분류별 예산 집행률 계산',
    description: '전체 기간의 분류별 예산, 지출, 남은 금액, 집행률(%), 초과 여부를 계산한다.',
    parameters: noParameters,
    run: (db) => budgetUsage(db),
    count: (result) => result.categories.length,
  },
  get_dues_summary: {
    label: '학생회비 납부 현황 조회',
    description: '학생회비 납부·미납 인원과 금액, 납부율(%)을 조회한다.',
    parameters: noParameters,
    run: (db) => duesSummary(db),
    count: (result) => result.totalCount,
  },
  get_event_summary: {
    label: '행사 신청 현황 조회',
    description: '행사별 날짜, 상태, 정원, 신청 인원을 조회한다.',
    parameters: noParameters,
    run: (db) => ({ events: eventSummary(db).map((e) => ({ ...e, title: maskStudents(db, e.title) })) }),
    count: (result) => result.events.length,
  },
};

export const toolDeclarations = Object.entries(tools).map(([name, tool]) => ({
  type: 'function',
  name,
  description: tool.description,
  parameters: tool.parameters,
}));

export function runTool(db, name, args = {}) {
  const tool = Object.hasOwn(tools, name) ? tools[name] : null;
  if (!tool) return { name, label: name, args, result: { error: '사용할 수 없는 도구입니다.' } };
  const result = tool.run(db, args ?? {});
  if (!result.error && !tool.count(result)) result.dataStatus = '데이터 부족: 조건에 해당하는 등록 기록이 없음';
  return { name, label: tool.label, args, result };
}
