// 사용자가 고칠 수 있는 오류입니다. 메시지가 화면에 그대로 표시됩니다.
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value); // 2월 30일 등을 거름
}

export function requireText(value, label, max = 100) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new UserError(`${label}을(를) 입력해 주세요.`);
  if (text.length > max) throw new UserError(`${label}은(는) ${max}자 이내로 입력해 주세요.`);
  return text;
}

export function requireDate(value, label) {
  if (!isDate(value)) throw new UserError(`${label}을(를) 올바르게 입력해 주세요.`);
  return value;
}

export function requireInteger(value, label, max, min = 1) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new UserError(`${label}은(는) ${min} 이상 ${max.toLocaleString('ko-KR')} 이하의 정수여야 합니다.`);
  }
  return value;
}
