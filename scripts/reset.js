import readline from 'node:readline/promises';
import { createStore, DB_FILE } from '../src/store.js';

const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = await prompt.question('등록한 모든 데이터를 비웁니다. 계속하려면 "초기화"를 입력하세요: ');
prompt.close();

if (answer.trim() === '초기화') {
  const backup = createStore(process.env.DB_FILE || DB_FILE).reset();
  console.log(`모든 데이터를 비웠습니다. 이전 데이터 백업: ${backup}`);
} else {
  console.log('취소했습니다. 데이터는 그대로입니다.');
}
