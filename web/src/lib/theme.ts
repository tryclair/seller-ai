import { useEffect, useState } from 'react';
export type Theme = 'light' | 'dark' | 'system';
// Light unless the owner picks Dark or System. The key changed when light became the default, so
// a 'system' saved by the old page (which saved it without anyone choosing) no longer applies.
const KEY = 'sellerinfra-theme-choice';
const read = (): Theme => {
  try {
    return (localStorage.getItem(KEY) as Theme) || 'light';
  } catch {
    return 'light';
  }
};
const apply = (theme: Theme) => {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
};
apply(read());
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => {
    apply(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {}
    if (theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);
  return [theme, setTheme] as const;
}
