import { createApp } from './src/app.js';
import { createStore, DB_FILE } from './src/store.js';
import { createAgent } from './src/agent/agent.js';

const { ADMIN_PASSWORD, GEMINI_API_KEY } = process.env;
const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const fallbackModel = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
const port = Number(process.env.PORT || 3000);

if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD가 없습니다. .env.example을 .env로 복사하고 비밀번호를 입력해 주세요.');
  process.exit(1);
}

const app = createApp({
  store: createStore(process.env.DB_FILE || DB_FILE),
  agent: createAgent({ apiKey: GEMINI_API_KEY, model, fallbackModel }),
  adminPassword: ADMIN_PASSWORD,
});

// 127.0.0.1: 내 컴퓨터에서만 접속할 수 있습니다.
const server = app.listen(port, '127.0.0.1', (error) => {
  if (error) return; // 아래 error 이벤트에서 처리
  console.log(`Campus ON 실행 중: http://localhost:${port}`);
  console.log(GEMINI_API_KEY ? `AI: Gemini (${model})` : 'AI: 기본 분석 (GEMINI_API_KEY 없음)');
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `${port}번 포트를 이미 사용 중입니다. .env의 PORT를 3001로 바꿔 보세요.`
    : error.message);
  process.exit(1);
});
