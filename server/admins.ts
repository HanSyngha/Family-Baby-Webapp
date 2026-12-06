/**
 * 땅콩패밀리 접근 및 관리자 권한을 가진 고정 사용자 ID 목록.
 *
 * - 1 = 한승하
 * - 3 = 황하람
 *
 * 이름이나 role='master'로 판정하지 않는 이유:
 * - 카카오·네이버 닉네임은 누구나 '한승하'·'황하람'으로 바꿀 수 있어, 이름으로 권한을 주면
 *   같은 닉네임을 쓰는 제3자 계정이 관리자가 될 수 있다.
 * - 땅콩땅콩(relatives) 동기화가 사진 업로더 표시용으로 family users에 계정을 자동 생성할 때
 *   relatives의 role을 복사하면 비관리자도 master가 될 수 있었다.
 * - Peanut World 등 다른 앱도 family users.role='master'를 관리자 판정에 참조하므로,
 *   땅콩패밀리 접근·권한 판정은 DB 고정 ID 화이트리스트 한 곳에서 관리하고 role은 이에 맞춰 유지한다.
 */
export const ADMIN_USER_IDS: readonly number[] = [1, 3];

export function isAdminUserId(userId: unknown): userId is number {
  return typeof userId === 'number' && Number.isInteger(userId) && ADMIN_USER_IDS.includes(userId);
}
