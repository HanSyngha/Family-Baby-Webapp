/** 이름 뒤에 받침에 맞는 '이/가'를 붙인다. 한글로 끝나지 않으면 '이(가)'. */
export function withSubject(name: string): string {
  const c = name.charCodeAt(name.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return name + ((c - 0xac00) % 28 ? '이' : '가');
  return `${name}이(가)`;
}
