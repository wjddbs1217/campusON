import fs from 'node:fs';
import path from 'node:path';

export const DB_FILE = path.join(import.meta.dirname, '..', 'data', 'db.json');

// 처음 실행할 때의 빈 데이터입니다.
export const emptyDb = () => ({
  semester: '',
  defaultDue: 0,
  students: [],
  events: [],
  transactions: [],
  budgets: [],
  notices: [],
  reports: [],
});

// JSON 파일 하나를 데이터베이스처럼 사용합니다.
export function createStore(file = DB_FILE) {
  function write(db) {
    // 저장 도중 꺼져도 원본이 깨지지 않도록 임시 파일에 쓴 뒤 교체합니다.
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(db, null, 2) + '\n', { encoding: 'utf8', flush: true });
    fs.renameSync(temp, file);
  }
  const read = () => ({ ...emptyDb(), ...JSON.parse(fs.readFileSync(file, 'utf8')) });

  // 데이터 파일이 없을 때만 새로 만듭니다. 있으면 그대로 이어서 사용합니다.
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    write(emptyDb());
  }

  return {
    read,
    // 지우기 전에 기존 데이터를 백업하고, 백업 파일 경로를 돌려줍니다.
    reset() {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = path.join(path.dirname(file), `backup-${stamp}.json`);
      fs.copyFileSync(file, backup);
      write(emptyDb());
      return backup;
    },
    // change 함수에서 오류가 나면 파일은 바뀌지 않습니다.
    update(change) {
      const db = read();
      const result = change(db);
      write(db);
      return result;
    },
  };
}
