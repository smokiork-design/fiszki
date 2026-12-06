/** Motyw: automatyczny (jak w systemie), jasny albo ciemny. Ustawienie jest osobne dla każdego urządzenia. */
export type Theme = 'auto' | 'light' | 'dark';
const ORDER: Theme[] = ['auto', 'light', 'dark'];
const LABEL: Record<Theme, [string, string]> = { auto: ['🌓', 'Auto'], light: ['☀️', 'Jasny'], dark: ['🌙', 'Ciemny'] };

export const getTheme = (): Theme => (localStorage.getItem('theme') as Theme) || 'auto';

export function applyTheme(t: Theme = getTheme()) {
  if (t === 'auto') { localStorage.removeItem('theme'); delete document.documentElement.dataset.theme; }
  else { localStorage.setItem('theme', t); document.documentElement.dataset.theme = t; }
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0d1117' : '#1f6feb');
  const btn = document.querySelector<HTMLButtonElement>('header .theme');
  if (btn) { const [icon, name] = LABEL[t]; const span = document.createElement('span'); span.textContent = ` ${name}`; btn.replaceChildren(icon, span); btn.title = `Motyw: ${name} (klawisz D zmienia)`; }
}

export const cycleTheme = () => applyTheme(ORDER[(ORDER.indexOf(getTheme()) + 1) % ORDER.length]);

export function initTheme() {
  applyTheme();
  document.querySelector<HTMLButtonElement>('header .theme')?.addEventListener('click', cycleTheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
}
