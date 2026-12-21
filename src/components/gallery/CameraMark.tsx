// 액션캠(Insta360)으로 찍은 영상은 올린 사람 프사 자리에 이 렌즈 표시를 띄운다 (media.camera === 'insta360')
export function isActionCam(item: { camera?: string | null }): boolean {
  return item.camera === 'insta360';
}

export function CameraMark() {
  return (
    <svg viewBox="0 0 32 32" width="100%" height="100%" aria-label="Insta360" role="img" style={{ display: 'block' }}>
      <circle cx="16" cy="16" r="16" fill="#111" />
      <circle cx="16" cy="16" r="10.5" fill="#2a2a2a" stroke="#8a8a8a" strokeWidth="1.6" />
      <circle cx="16" cy="16" r="6" fill="#0b1d33" stroke="#3d6fa8" strokeWidth="1.2" />
      <circle cx="13.8" cy="13.8" r="1.8" fill="#9fd0ff" opacity="0.85" />
      <circle cx="24.5" cy="8" r="1.6" fill="#ffc400" />
    </svg>
  );
}
