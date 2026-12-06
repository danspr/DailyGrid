import { useEffect } from 'react';

let lockCount = 0;
let savedScrollY = 0;

function applyLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  savedScrollY = window.scrollY || window.pageYOffset || 0;
  document.documentElement.style.overflow = 'hidden';
  document.documentElement.style.overscrollBehavior = 'none';
  document.body.style.overflow = 'hidden';
  document.body.style.overscrollBehavior = 'none';
  document.body.style.position = 'fixed';
  document.body.style.top = `-${savedScrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
}

function clearLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  document.documentElement.style.overflow = '';
  document.documentElement.style.overscrollBehavior = '';
  document.body.style.overflow = '';
  document.body.style.overscrollBehavior = '';
  document.body.style.position = '';
  document.body.style.top = '';
  document.body.style.left = '';
  document.body.style.right = '';
  window.scrollTo(0, savedScrollY);
}

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    lockCount++;
    if (lockCount === 1) {
      applyLock();
    }
    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        clearLock();
      }
    };
  }, [locked]);
}
