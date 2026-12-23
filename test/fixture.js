import { emptyDb } from '../src/store.js';

// 테스트에서만 쓰는 입력값입니다. 실제 데이터 파일에는 저장되지 않습니다.
export const testDb = () => ({
  ...emptyDb(),
  semester: '테스트 학기',
  students: [
    { id: 's1', studentNo: 'TEST-0001', name: '테스트학생일', department: '학과', dueAmount: 30000, paid: true, paidAt: '2026-09-03' },
    { id: 's2', studentNo: 'TEST-0002', name: '테스트학생이', department: '학과', dueAmount: 30000, paid: false, paidAt: null },
  ],
  transactions: [
    { id: 't1', type: 'income', category: '지원금', description: '지원', amount: 100000, date: '2026-09-05' },
    { id: 't2', type: 'expense', category: '행사비', description: '대관', amount: 60000, date: '2026-10-01' },
  ],
  budgets: [{ id: 'b1', category: '행사비', amount: 50000 }, { id: 'b2', category: '기타', amount: 0 }],
  events: [{ id: 'e1', title: '테스트학생일 환영회', date: '2026-10-01', place: '강당', capacity: 10, applicants: [{ studentId: 's1', appliedAt: '2026-09-20' }] }],
});
