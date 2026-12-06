/**
 * Treść karty: zwykły tekst plus
 *   $…$ lub \(…\)    wzór w linii (LaTeX, renderowany przez KaTeX)
 *   $$…$$ lub \[…\]  wzór wyśrodkowany w osobnej linii
 *   ![opis](adres)   obrazek (np. schemat obwodu); adres względny liczy się od pliku talii
 *   \$               zwykły znak dolara
 * Tekst trafia do DOM jako węzły tekstowe, więc treść karty nie może wstrzyknąć HTML.
 */
import 'katex/dist/katex.min.css';

type Katex = typeof import('katex').default;
let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;
/** KaTeX ładujemy osobno (to spora biblioteka), ale od razu przy starcie, żeby był też offline. */
export const loadKatex = () => (loading ??= import('katex').then(m => (katex = m.default)));

type Part = { t: 'text'; v: string } | { t: 'math'; v: string; display: boolean } | { t: 'img'; alt: string; src: string };

// Kolejność ma znaczenie: $$ przed $. Pojedynczy $ wymaga znaku innego niż spacja zaraz po otwarciu
// i przed zamknięciem (jak w Pandocu), żeby „5 $ i 10 $” zostało zwykłym tekstem.
const TOKEN = /\\\$|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?=\S)((?:\\\$|[^$\n])+?)(?<=\S)\$(?!\d)|!\[([^\]\n]*)\]\(([^)\s]+)\)/g;

export function parseRich(text: string): Part[] {
  const out: Part[] = [];
  let last = 0, buf = '';
  for (const m of text.matchAll(TOKEN)) {
    buf += text.slice(last, m.index);
    last = m.index! + m[0].length;
    if (m[0] === '\\$') { buf += '$'; continue; }
    if (buf) { out.push({ t: 'text', v: buf }); buf = ''; }
    if (m[1] !== undefined || m[2] !== undefined) out.push({ t: 'math', v: (m[1] ?? m[2]).trim(), display: true });
    else if (m[3] !== undefined || m[4] !== undefined) out.push({ t: 'math', v: (m[3] ?? m[4]).trim(), display: false });
    else out.push({ t: 'img', alt: m[5], src: m[6] });
  }
  buf += text.slice(last);
  if (buf) out.push({ t: 'text', v: buf });
  return out;
}

export const hasRich = (text: string) => parseRich(text).some(p => p.t !== 'text');

function renderMath(el: HTMLElement, tex: string, display: boolean) {
  el.innerHTML = katex!.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html', trust: false, strict: false });
}

/** Buduje element z treścią karty. */
export function rich(text: string, tag: 'div' | 'span' = 'div'): HTMLElement {
  const box = document.createElement(tag);
  box.className = 'rich';
  for (const p of parseRich(text)) {
    if (p.t === 'text') box.append(p.v);
    else if (p.t === 'img') {
      const img = document.createElement('img');
      img.alt = p.alt; img.loading = 'lazy'; img.decoding = 'async';
      if (/^(https?:|data:image\/|\.{0,2}\/)/i.test(p.src) || !/^[a-z]+:/i.test(p.src)) img.src = p.src;
      box.append(img);
    } else {
      const el = document.createElement(p.display ? 'div' : 'span');
      el.className = p.display ? 'math display' : 'math';
      el.textContent = p.v; // zanim KaTeX się wczyta (albo gdy go nie ma) widać źródło wzoru
      if (katex) renderMath(el, p.v, p.display);
      else loadKatex().then(() => renderMath(el, p.v, p.display)).catch(() => {});
      box.append(el);
    }
  }
  return box;
}

/**
 * Zamienia względne adresy obrazków na pełne, licząc od adresu pliku talii.
 * Wołane przy dodawaniu gotowej talii, bo karta w bazie nie pamięta, skąd przyszła.
 */
export function absolutizeImages(text: string, base: string): string {
  return text.replace(/!\[([^\]\n]*)\]\(([^)\s]+)\)/g, (all, alt, src) => {
    if (/^[a-z]+:/i.test(src)) return all;
    try { return `![${alt}](${new URL(src, base).href})`; } catch { return all; }
  });
}
