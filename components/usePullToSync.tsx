import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';

/**
 * Pull-to-sync: swipe down while scrolled to the top runs a sync, like
 * pull-to-refresh in SNS/browser apps. Native non-passive listeners so
 * the pull can preventDefault the scroll/bounce. Finger travel is damped
 * 0.5x; the trigger is 80px of finger travel (40 internal).
 */
export function usePullToSync(
  scrollRef: React.RefObject<HTMLElement | null>,
  onPullSync?: () => Promise<void> | void,
  beforeSync?: () => void,
  deps: unknown[] = [],
) {
  const [pullDist, setPullDist] = useState(0);
  const [pullSyncing, setPullSyncing] = useState(false);
  const pullRef = useRef<{ x: number; y: number; dist: number } | null>(null);
  const beforeSyncRef = useRef(beforeSync);
  beforeSyncRef.current = beforeSync;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onPullSync) return;
    const THRESHOLD = 40;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || el.scrollTop > 0) { pullRef.current = null; return; }
      pullRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, dist: 0 };
    };
    const onMove = (e: TouchEvent) => {
      const pull = pullRef.current;
      if (!pull || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - pull.x;
      const dy = e.touches[0].clientY - pull.y;
      if (dy <= 0 || Math.abs(dx) > dy) {
        if (pull.dist > 0) { pull.dist = 0; setPullDist(0); }
        if (dy < -12 || Math.abs(dx) > 24) pullRef.current = null;
        return;
      }
      if (dy > 8) e.preventDefault();
      pull.dist = Math.min(56, dy * 0.5);
      setPullDist(pull.dist);
    };
    const onEnd = async () => {
      const pull = pullRef.current;
      pullRef.current = null;
      if (!pull) return;
      if (pull.dist >= THRESHOLD) {
        setPullDist(THRESHOLD);
        setPullSyncing(true);
        try {
          beforeSyncRef.current?.();
          await onPullSync();
        } finally {
          setPullSyncing(false);
          setPullDist(0);
        }
      } else {
        setPullDist(0);
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onPullSync, ...deps]);

  const indicator = (pullDist > 0 || pullSyncing) ? (
    <div
      className="pull-sync-indicator"
      style={{
        transform: `translate(-50%, ${pullDist - 36}px)`,
        opacity: Math.min(1, pullDist / 24),
      }}
    >
      <RefreshCw
        size={18}
        className={pullSyncing ? 'animate-spin' : ''}
        style={pullSyncing ? undefined : { transform: `rotate(${pullDist * 3}deg)` }}
      />
    </div>
  ) : null;

  return { indicator };
}
