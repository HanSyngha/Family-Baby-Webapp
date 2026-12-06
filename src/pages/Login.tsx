import { useSearchParams } from 'react-router-dom';
import styles from './Login.module.css';

const IS_PWA = typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches;
const RELATIVES_URL = 'https://syngha.synology.me:2280';

interface Props {
  denied?: boolean;
}

function handleLogin(e: React.MouseEvent, provider: string) {
  e.preventDefault();
  document.cookie = `fapp_mode=${IS_PWA ? 'pwa' : 'browser'}; path=/; max-age=300; SameSite=Lax`;
  window.location.href = `/api/auth/${provider}`;
}

export default function Login({ denied = false }: Props) {
  const [searchParams] = useSearchParams();
  const isDenied = denied || searchParams.get('denied') === '1';

  return (
    <div className={styles.container}>
      <div className={styles.card}>
        <div className={styles.iconWrap}>
          <img src="/icons/logo-web.png" alt="땅콩패밀리" className={styles.logo} />
        </div>
        <h1 className={styles.title}>땅콩패밀리</h1>
        <p className={styles.subtitle}>우리 가족 종합 앱</p>

        {isDenied && (
          <div className={styles.deniedBox} role="alert">
            <p className={styles.deniedText}>
              땅콩패밀리는 승하·하람 전용이에요. 사진은 땅콩땅콩에서 보실 수 있어요
            </p>
            <a href={RELATIVES_URL} className={styles.relativesBtn}>
              땅콩땅콩 열기
            </a>
          </div>
        )}

        <div className={styles.buttons}>
          <a
            href="/api/auth/kakao"
            onClick={(e) => handleLogin(e, 'kakao')}
            className={`${styles.kakao} ${isDenied ? styles.kakaoSecondary : ''}`}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="#3d1d00" aria-hidden="true">
              <path d="M12 3C6.48 3 2 6.36 2 10.44c0 2.62 1.75 4.93 4.38 6.24l-1.12 4.16c-.1.36.3.65.62.45l4.97-3.27c.37.03.75.05 1.15.05 5.52 0 10-3.36 10-7.63S17.52 3 12 3z"/>
            </svg>
            {isDenied ? '다른 계정으로 로그인' : '카카오로 시작하기'}
          </a>
        </div>
      </div>
    </div>
  );
}
