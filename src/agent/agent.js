import { GoogleGenAI } from '@google/genai';
import { maskStudents, runTool, toolDeclarations } from './tools.js';
import { hasNoData, missingData, today } from '../finance.js';
import { UserError } from '../validate.js';

const MAX_TOOL_ROUNDS = 5;
const TIME_LIMIT_MS = 30_000; // 모델 하나에 쓰는 최대 시간

const LACK = '등록된 데이터가 부족하여 분석할 수 없습니다.';

const instructions = (semester) => `너는 대학교 학생회의 예산 분석을 돕는 AI Agent다. 오늘은 ${today()}이고, 데이터는 ${semester ? `${semester}에 ` : ''}학생회가 직접 등록한 전체 기록이다. "이번 학기"는 기간을 생략한 전체 기간을 뜻한다.

규칙:
- 반드시 먼저 도구를 호출해 데이터를 조회한다. 결산 보고서에는 네 가지 도구를 모두 사용한다.
- 금액과 비율은 도구 결과에 있는 숫자만 쓴다. 직접 계산하거나 추측하지 않는다.
- 너는 초안만 작성한다. 저장했다거나 승인되었다고 말하지 않는다.
- 도구로 확인할 수 없는 내용은 확인할 수 없다고 쓴다.
- 도구 결과에 dataStatus가 있으면 데이터가 부족한 것이다. 그 항목에는 "${LACK}"라고만 쓴다. 예시, 가정, 일반적인 수치로 채우지 않는다.
- 개선 제안도 도구 결과에서 확인된 사실에만 근거한다.
- 한국어로 쓰고 마크다운 기호(#, *, |)는 쓰지 않는다. 금액은 1,000원 형식으로 쓴다.

최종 답변은 아래 형식을 그대로 지킨다.
[분석]
핵심 분석 3~5줄
[제목]
보고서 제목 한 줄
[보고서]
1. 재정 현황, 2. 분류별 예산 집행, 3. 학생회비, 4. 행사, 5. 개선 제안 순서의 보고서 본문`;

export function createGeminiClient(apiKey) {
  const ai = new GoogleGenAI({ apiKey });
  // SDK가 뒤에서 재시도하면 실제 오류 대신 시간 초과만 보이므로 끕니다.
  return (params, options) => ai.interactions.create(params, { ...options, retries: { strategy: 'none' } });
}

// 형식을 지키지 않은 답변도 잃어버리지 않도록 전체를 본문으로 사용합니다.
export function parseAnswer(text) {
  const match = text.match(/\[분석\]([\s\S]*?)\[제목\]([\s\S]*?)\[보고서\]([\s\S]*)/);
  const [analysis, title, content] = match ? match.slice(1).map((part) => part.trim()) : [];
  if (!content) return { analysis: '', title: '예산 분석 보고서', content: text.trim() };
  return { analysis, title: title.slice(0, 100) || '예산 분석 보고서', content };
}

async function runGemini({ request, db, createInteraction, model, timeLimitMs }) {
  const deadline = Date.now() + timeLimitMs;
  const toolLog = [];
  const history = [{ type: 'user_input', content: [{ type: 'text', text: maskStudents(db, request) }] }];

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error('TIMEOUT');

    const interaction = await withTimeout(
      createInteraction(
        {
          model,
          system_instruction: instructions(db.semester),
          tools: toolDeclarations,
          input: history,
          store: false, // 대화 기록을 Google 서버에 보관하지 않도록 요청
        },
        { timeout_ms: remaining },
      ),
      remaining,
    );

    const steps = interaction.steps ?? [];
    const calls = steps.filter((step) => step.type === 'function_call');
    if (calls.length === 0) {
      if (toolLog.length === 0) throw new Error('NO_TOOL'); // 근거 없는 숫자를 막음
      const text = interaction.output_text?.trim();
      if (!text) throw new Error('EMPTY');
      return { ...parseAnswer(text), toolLog };
    }

    history.push(...steps);
    for (const call of calls) {
      const entry = runTool(db, call.name, call.arguments);
      toolLog.push(entry);
      history.push({
        type: 'function_result',
        name: call.name,
        call_id: call.id,
        result: JSON.stringify(entry.result),
      });
    }
  }
  throw new Error('TOO_MANY_ROUNDS');
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const won = (amount) => `${amount.toLocaleString('ko-KR')}원`;
const rate = (value) => (value === null ? '예산 없음' : `${value}%`);

// 기본 분석: 숫자는 실제 도구로 계산하고 문장은 정해진 틀을 사용합니다.
export function runBasic(db) {
  const toolLog = toolDeclarations.map(({ name }) => runTool(db, name));
  const [finance, budget, dues, { events }] = toolLog.map((entry) => entry.result);
  const over = budget.categories.filter((c) => c.overBudget);
  const near = budget.categories.filter((c) => !c.overBudget && c.usagePercent >= 80);
  const names = (list) => list.map((c) => c.category).join(', ');

  const advice = [
    over.length ? `예산을 초과한 ${names(over)}의 지출 내역을 확인하고 추가 지출을 조정합니다.` : null,
    near.length ? `집행률이 80% 이상인 ${names(near)}의 남은 예산을 점검합니다.` : null,
    dues.unpaidCount ? `미납 학생 ${dues.unpaidCount}명에게 납부 일정을 다시 안내합니다.` : null,
  ].filter(Boolean);
  if (!advice.length) advice.push('등록된 데이터에서 별도의 조치가 필요한 항목은 확인되지 않았습니다.');
  const missing = missingData(db);
  const has = (area) => !missing.includes(area);

  return {
    toolLog,
    analysis: [
      has('수입·지출') && `현재 잔액은 ${won(finance.balance)}입니다.`,
      has('예산') && `전체 예산 집행률은 ${rate(budget.usagePercent)}입니다.`,
      has('예산') && (over.length ? `예산 초과 분류: ${names(over)}` : '예산을 초과한 분류는 없습니다.'),
      has('학생회비') && `학생회비 납부율은 ${rate(dues.paidPercent)}이며 미납 금액은 ${won(dues.unpaidAmount)}입니다.`,
      missing.length > 0 && `데이터가 부족한 항목: ${missing.join(', ')}`,
    ].filter(Boolean).join('\n'),
    title: `${db.semester} 학생회 예산 결산 보고서`.trim(),
    content: [
      `작성 기준일: ${today()}`,
      '',
      '1. 재정 현황',
      ...(has('수입·지출') ? [
        `총수입: ${won(finance.totalIncome)} (학생회비 ${won(finance.duesIncome)}, 기타 수입 ${won(finance.otherIncome)})`,
        `총지출: ${won(finance.totalExpense)}`,
        `잔액: ${won(finance.balance)}`,
      ] : [LACK]),
      '',
      '2. 분류별 예산 집행',
      ...(has('예산') ? budget.categories.map((c) =>
        `${c.category}: 예산 ${won(c.budget)}, 지출 ${won(c.spent)}, 집행률 ${rate(c.usagePercent)}${c.overBudget ? ' (예산 초과)' : ''}`) : [LACK]),
      '',
      '3. 학생회비',
      has('학생회비') ? `납부 ${dues.paidCount}명, 미납 ${dues.unpaidCount}명, 납부율 ${rate(dues.paidPercent)}` : LACK,
      '',
      '4. 행사',
      ...(has('행사') ? events.map((e) => `${e.title} (${e.date}, ${e.status}): 신청 ${e.applicantCount}명 / 정원 ${e.capacity}명`) : [LACK]),
      '',
      '5. 개선 제안',
      ...advice.map((line) => `- ${line}`),
    ].join('\n'),
  };
}

function explainFailure(error) {
  const status = error?.statusCode ?? error?.status;
  const detail = `${error?.message ?? ''} ${error?.body ?? ''}`; // 잘못된 키는 400 오류의 body에 표시됨
  if (error?.message === 'TIMEOUT' || /timeout/i.test(error?.name ?? '')) return 'Gemini 응답 시간이 초과되었습니다.';
  if (error?.message === 'NO_TOOL') return 'Gemini가 데이터를 조회하지 않고 답변했습니다.';
  if (status === 401 || status === 403 || /api key/i.test(detail)) return 'Gemini API 키를 확인해 주세요.';
  if (status === 404) return 'GEMINI_MODEL의 모델 이름을 확인해 주세요.';
  if (status === 429) return 'Gemini 사용 한도를 초과했습니다.';
  if (status === 503) return 'Gemini 서버가 혼잡합니다. 잠시 후 다시 시도해 주세요.';
  return 'Gemini 연결에 실패했습니다.';
}

// 다른 모델로 바꾸면 해결될 수 있는 오류인지 확인합니다. (시간 초과, 한도 초과, 서버 혼잡)
const isBusy = (error) => error?.message === 'TIMEOUT' || /timeout/i.test(error?.name ?? '') || [429, 503].includes(error?.statusCode ?? error?.status);

export function createAgent({ apiKey, model = 'gemini-3.8-flash', fallbackModel, createInteraction, timeLimitMs = TIME_LIMIT_MS } = {}) {
  const call = createInteraction ?? (apiKey ? createGeminiClient(apiKey) : null);
  return {
    async run({ request, db }) {
      // 등록된 데이터가 전혀 없으면 AI를 호출하지도, 초안을 만들지도 않습니다.
      if (hasNoData(db)) throw new UserError('분석할 데이터가 부족합니다. 학생, 행사, 예산, 수입·지출 중 하나 이상을 먼저 등록해 주세요.', 422);
      const missing = missingData(db);
      if (!call) return { mode: 'basic', notice: 'GEMINI_API_KEY가 없어 기본 분석으로 작성했습니다.', missing, ...runBasic(db) };
      const run = (name) => runGemini({ request, db, createInteraction: call, model: name, timeLimitMs });
      try {
        try {
          return { mode: 'gemini', notice: '', missing, ...await run(model) };
        } catch (error) {
          if (!fallbackModel || fallbackModel === model || !isBusy(error)) throw error;
          return { mode: 'gemini', notice: `${model} 모델이 응답하지 않아 ${fallbackModel} 모델로 작성했습니다.`, missing, ...await run(fallbackModel) };
        }
      } catch (error) {
        const detail = [error?.message ?? error, error?.body].filter(Boolean).join('\n').slice(0, 1000);
        console.error('[Agent]', apiKey ? detail.replaceAll(apiKey, '***') : detail);
        return { mode: 'basic', notice: `${explainFailure(error)} 기본 분석으로 전환했습니다.`, missing, ...runBasic(db) };
      }
    },
  };
}
