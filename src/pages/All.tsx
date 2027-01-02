import { Link } from 'react-router-dom';
import type { NavItem } from '../components/layout/AppShell';
import styles from './All.module.css';

interface Props {
  items: NavItem[];
  badgeFor: (path: string) => number;
}

function toneClassFor(path: string): string {
  if (path === '/immigration') return styles.toneImmigration;
  if (path === '/ledger') return styles.toneLedger;
  if (path === '/mart') return styles.toneMart;
  if (path === '/king') return styles.toneKing;
  if (path === '/mood') return styles.toneMood;
  if (path === '/housing') return styles.toneHousing;
  if (path === '/house-tour') return styles.toneHouseTour;
  if (path === '/docs') return styles.toneDocs;
  if (path === '/cooking') return styles.toneCooking;
  if (path === '/outings') return styles.toneOutings;
  if (path === '/parenting') return styles.toneParenting;
  if (path === '/life') return styles.toneLife;
  return styles.toneDefault;
}

export default function All({ items, badgeFor }: Props) {
  return (
    <div className={styles.layout}>
      <div className={styles.pageHeader}>
        <div className={styles.brand}>
          <div className={styles.brandBlock}>
            <img src="/icons/logo-web.png" alt="" className={styles.pageLogo} />
            <span className={styles.brandName}>땅콩패밀리</span>
          </div>
          <h1 className={styles.pageTitle}>전체</h1>
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionLabel}>보관된 메뉴</div>
        <div className={styles.tileList}>
          {items.map((item, i) => {
            const Icon = item.icon;
            const badge = badgeFor(item.path);
            return (
              <Link
                key={item.path}
                to={item.path}
                className={styles.tile}
                style={{ animationDelay: `${i * 45}ms` }}
              >
                <span className={`${styles.tileIconWrap} ${toneClassFor(item.path)}`} aria-hidden="true">
                  <Icon active={false} />
                </span>
                <span className={styles.tileBody}>
                  <span className={styles.tileLabel}>{item.label}</span>
                  {item.description && (
                    <span className={styles.tileDesc}>{item.description}</span>
                  )}
                </span>
                <span className={styles.tileRight}>
                  {badge > 0 && (
                    <span
                      className={styles.tileBadge}
                      aria-label={`투표 기다리는 안건 ${badge}건`}
                    >
                      <span className={styles.tileBadgeText}>투표 대기 </span>
                      {badge}
                    </span>
                  )}
                  <svg
                    className={styles.tileChevron}
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
