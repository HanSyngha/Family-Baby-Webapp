import { useState, useEffect, useCallback } from 'react';
import { peekGalleryReturnScope } from '../lib/galleryReturn';
import { api, type User } from '../api';
import GalleryView from './GalleryView';
import styles from './Gallery.module.css';
import Icon, { type IconName } from '../components/ui/Icon';

interface Props {
  user: User;
  active?: boolean;
}

// 여행 앨범은 바텀탭 '여행 > 앨범'으로 이동했다.
type Tab = 'seol' | 'private';

export default function Gallery({ user, active = true }: Props) {
  const isMaster = user.role === 'master';
  // 타임라인에서 개인공간 날짜를 골라 들어온 경우 개인 탭부터 연다
  const [tab, setTab] = useState<Tab>(() => (isMaster && peekGalleryReturnScope() === 'private' ? 'private' : 'seol'));
  // 처음 보는 탭만 마운트해 개인공간 4만여 건 초기 조회를 막는다. 한 번 연 탭은 유지한다.
  const [mountedTabs, setMountedTabs] = useState<Record<Tab, boolean>>(() => ({
    seol: tab === 'seol',
    private: tab === 'private',
  }));
  const selectTab = useCallback((next: Tab) => {
    setTab(next);
    setMountedTabs(prev => (prev[next] ? prev : { ...prev, [next]: true }));
  }, []);
  const [babyBirth, setBabyBirth] = useState<string | null>(null);
  const [metaVersion, setMetaVersion] = useState(0);
  const bumpMetaVersion = useCallback(() => setMetaVersion(v => v + 1), []);

  useEffect(() => {
    api.getBabies()
      .then(bs => { const b = bs.find(x => x.name === '한설') ?? bs[0]; setBabyBirth(b?.birthDate ?? null); })
      .catch(() => {});
  }, []);

  const TABS: { value: Tab; label: string; lock?: boolean }[] = [
    { value: 'seol', label: '땅땅&콩콩' },
    ...(isMaster ? [{ value: 'private' as Tab, label: '개인', lock: true }] : []),
  ];
  const activeIdx = Math.max(0, TABS.findIndex(t => t.value === tab));

  return (
    <div className={styles.galleryWrap}>
      {/* Sub-tabs (바텀탭 5개는 고정, 갤러리 내부 서브탭) */}
      <div className={styles.subTabs}>
        <div className={styles.subTabTrack}>
          {TABS.map(t => (
            <button
              key={t.value}
              className={`${styles.subTab} ${tab === t.value ? styles.subTabActive : ''}`}
              onClick={() => selectTab(t.value)}
            >
              {t.lock && <Icon name="lock" size={13} className={styles.lockIcon} />}
              {t.label}
            </button>
          ))}
          <div
            className={styles.subTabIndicator}
            style={{ transform: `translateX(${activeIdx * 100}%)`, width: `${100 / TABS.length}%` }}
          />
        </div>
      </div>

      {/* 한설 = 공유 갤러리 전체 */}
      {mountedTabs.seol && (
        <div className={styles.tabContent} style={{ display: tab === 'seol' ? 'block' : 'none' }}>
          <GalleryView user={user} scope="shared" embedded babyBirth={babyBirth} active={active && tab === 'seol'} metaVersion={metaVersion} onMetaUpdated={bumpMetaVersion} />
        </div>
      )}
      {/* 개인 (관리자만, 처음 열 때 마운트) */}
      {isMaster && mountedTabs.private && (
        <div className={styles.tabContent} style={{ display: tab === 'private' ? 'block' : 'none' }}>
          <GalleryView user={user} scope="private" embedded active={active && tab === 'private'} metaVersion={metaVersion} onMetaUpdated={bumpMetaVersion} />
        </div>
      )}
    </div>
  );
}
