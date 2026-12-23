import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgent } from '../src/agent/agent.js';
import { toolDeclarations } from '../src/agent/tools.js';
import { emptyDb } from '../src/store.js';
import { testDb } from './fixture.js';

// 실제 Gemini를 호출하지 않고 가짜 응답으로 확인합니다.
const db = testDb();
const toolCall = (name, args = {}) => ({ steps: [{ type: 'function_call', id: `call-${name}`, name, arguments: args }] });
const answer = (text) => ({ steps: [{ type: 'model_output' }], output_text: text });
const request = '예산을 분석해 줘';

test('Gemini의 도구 요청을 실행하고 결과를 돌려준 뒤 초안을 만든다', async () => {
  const inputs = [];
  const replies = [toolCall('get_finance_summary'), answer('[분석]\n양호\n[제목]\n결산\n[보고서]\n본문')];
  const agent = createAgent({
    createInteraction: async (params) => {
      inputs.push(structuredClone(params));
      return replies.shift();
    },
  });
  const result = await agent.run({ request, db });
  assert.equal(result.mode, 'gemini');
  assert.deepEqual([result.analysis, result.title, result.content], ['양호', '결산', '본문']);
  const last = inputs[1].input.at(-1);
  assert.equal(last.call_id, 'call-get_finance_summary');
  assert.equal(JSON.parse(last.result).balance, 70000);
  assert.equal(inputs[1].store, false);
});

test('Gemini로 보내는 도구 결과에 학생 이름과 학번이 없다 (요청과 행사 이름에 적어도 가린다)', async () => {
  let sent = '';
  const replies = [{ steps: toolDeclarations.flatMap((t) => toolCall(t.name).steps) }, answer('본문')];
  const agent = createAgent({
    createInteraction: async (params) => {
      sent += JSON.stringify(params);
      return replies.shift();
    },
  });
  const named = `${db.students[0].name}(${db.students[1].studentNo})의 납부 여부는?`;
  assert.equal((await agent.run({ request: named, db })).toolLog.length, 4);
  assert.match(sent, /\[학생\] 환영회/);
  for (const student of db.students) {
    assert.ok(!sent.includes(student.name) && !sent.includes(student.studentNo));
  }
});

test('Agent에는 읽기 도구만 있고 없는 도구 요청은 거부한다', async () => {
  assert.ok(toolDeclarations.every((t) => t.name.startsWith('get_')));
  const replies = [toolCall('save_report'), answer('본문')];
  const result = await createAgent({ createInteraction: async () => replies.shift() }).run({ request, db });
  assert.match(result.toolLog[0].result.error, /사용할 수 없는/);
});

const failures = {
  'API 오류': async () => { throw Object.assign(new Error('quota'), { statusCode: 429 }); },
  '도구 없이 답변': async () => answer('잔액은 아마 100원'),
  '끝없는 도구 호출': async () => toolCall('get_dues_summary'),
  '응답 지연': () => new Promise(() => {}),
};
for (const [name, createInteraction] of Object.entries(failures)) {
  test(`${name} 시 기본 분석으로 전환한다`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const result = await createAgent({ createInteraction, timeLimitMs: 100 }).run({ request, db });
    assert.equal(result.mode, 'basic');
    assert.match(result.notice, /기본 분석으로 전환/);
    assert.match(result.content, /70,000원/);
  });
}

test('잘못된 API 키를 알려 준다', async (t) => {
  t.mock.method(console, 'error', () => {});
  const createInteraction = async () => { throw Object.assign(new Error('API error'), { statusCode: 400, body: 'API key not valid.' }); };
  assert.match((await createAgent({ createInteraction }).run({ request, db })).notice, /API 키를 확인/);
});

test('API 키가 없으면 기본 분석으로 실행한다', async () => {
  const result = await createAgent().run({ request, db });
  assert.equal(result.mode, 'basic');
  assert.equal(result.toolLog.length, 4);
});

test('등록된 데이터가 없으면 Gemini를 호출하지 않고 부족하다고 안내한다', async () => {
  let called = false;
  const agent = createAgent({ createInteraction: async () => { called = true; return answer('본문'); } });
  await assert.rejects(agent.run({ request, db: emptyDb() }), /데이터가 부족합니다/);
  assert.equal(called, false);
});

test('일부 데이터만 있으면 없는 항목을 데이터 부족으로 표시한다', async () => {
  const partial = { ...emptyDb(), students: db.students };
  const result = await createAgent().run({ request, db: partial });
  assert.deepEqual(result.missing, ['예산', '행사']);
  assert.match(result.content, /4\. 행사\n등록된 데이터가 부족하여/);
  assert.match(result.toolLog.at(-1).result.dataStatus, /데이터 부족/);
});

test('설정한 모델이 혼잡하면 예비 모델로 작성하고 알린다', async () => {
  const replies = [toolCall('get_dues_summary'), answer('본문')];
  const createInteraction = async ({ model }) => {
    if (model === 'main') throw Object.assign(new Error('busy'), { statusCode: 503 });
    return replies.shift();
  };
  const result = await createAgent({ createInteraction, model: 'main', fallbackModel: 'spare' }).run({ request, db });
  assert.equal(result.mode, 'gemini');
  assert.match(result.notice, /spare 모델로 작성/);
});
