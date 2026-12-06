/** Statystyki nauki liczone z historii ocen (db.reviews) i stanu kart. */
import { Rating } from 'ts-fsrs';
import { db, type Card, type Deck } from './db';
import { dayKey, startOfDay } from './exam';

export interface DayStat { key: string; date: Date; total: number; again: number; }
export interface Stats {
  streak: number;          // dni nauki z rzędu, kończące się dziś (albo wczoraj, jeśli dziś jeszcze nic)
  best: number;            // najdłuższa seria w historii
  studiedToday: boolean;
  today: number;           // powtórki dzisiaj
  totalReviews: number;
  retention30: number | null; // odsetek ocen innych niż „Nie wiem” w ostatnich 30 dniach
  days: DayStat[];         // ostatnie 30 dni, od najstarszego
  hardest: { card: Card; deck: Deck; lapses: number; again: number }[];
}

export async function computeStats(now = Date.now()): Promise<Stats> {
  const [reviews, cards, decks] = await Promise.all([db.reviews.toArray(), db.cards.toArray(), db.decks.toArray()]);
  const liveCards = new Map(cards.filter(c => !c.deleted).map(c => [c.id!, c]));
  const liveDecks = new Map(decks.filter(d => !d.deleted).map(d => [d.id!, d]));

  const perDay = new Map<string, { total: number; again: number }>();
  const againByCard = new Map<number, number>();
  for (const r of reviews) {
    const k = dayKey(+new Date(r.at));
    const d = perDay.get(k) ?? { total: 0, again: 0 };
    d.total++;
    if (r.rating === Rating.Again) { d.again++; againByCard.set(r.cardId, (againByCard.get(r.cardId) ?? 0) + 1); }
    perDay.set(k, d);
  }

  // seria: cofamy się dzień po dniu
  const today0 = startOfDay(now);
  const back = (n: number) => { const d = new Date(today0); d.setDate(d.getDate() - n); return d; };
  const studiedToday = perDay.has(dayKey(today0));
  let streak = 0;
  for (let i = studiedToday ? 0 : 1; perDay.has(dayKey(+back(i))); i++) streak++;

  // najdłuższa seria: po posortowanych dniach
  let best = 0, run = 0, prev = '';
  for (const k of [...perDay.keys()].sort()) {
    const [y, m, d] = k.split('-').map(Number);
    const yesterday = dayKey(+new Date(y, m - 1, d - 1));
    run = prev === yesterday ? run + 1 : 1;
    best = Math.max(best, run); prev = k;
  }

  const days: DayStat[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = back(i), key = dayKey(+date);
    days.push({ key, date, ...(perDay.get(key) ?? { total: 0, again: 0 }) });
  }
  const sum = days.reduce((a, d) => ({ total: a.total + d.total, again: a.again + d.again }), { total: 0, again: 0 });

  // najtrudniejsze: najwięcej zapomnień (lapses z FSRS), potem ocen „Nie wiem”, potem trudność FSRS
  const hardest = [...liveCards.values()]
    .filter(c => liveDecks.has(c.deckId))
    .map(c => ({ card: c, deck: liveDecks.get(c.deckId)!, lapses: c.srs.lapses, again: againByCard.get(c.id!) ?? 0 }))
    .filter(x => x.lapses + x.again > 0)
    .sort((a, b) => b.lapses - a.lapses || b.again - a.again || b.card.srs.difficulty - a.card.srs.difficulty)
    .slice(0, 15);

  return {
    streak, best, studiedToday, today: perDay.get(dayKey(today0))?.total ?? 0, totalReviews: reviews.length,
    retention30: sum.total ? (sum.total - sum.again) / sum.total : null, days, hardest,
  };
}

/** Słupki powtórek z ostatnich 30 dni (SVG, bez bibliotek). Dymki pokazują liczby dla dnia. */
export function reviewChart(days: DayStat[]): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 600, H = 160, pad = { l: 28, r: 4, t: 8, b: 20 };
  const max = Math.max(4, ...days.map(d => d.total));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const tick = [1, 2, 5, 10].map(m => m * step).find(t => max / t <= 4)!;
  const top = Math.ceil(max / tick) * tick;
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b, bw = iw / days.length;
  const y = (v: number) => pad.t + ih - (v / top) * ih;
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Powtórki dziennie w ostatnich 30 dniach' });
  for (let v = 0; v <= top; v += tick) {
    svg.append(el('line', { x1: pad.l, x2: W - pad.r, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }));
    svg.append(el('text', { x: pad.l - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, String(v)));
  }
  days.forEach((d, i) => {
    const x = pad.l + i * bw;
    const g = el('g', { class: 'bar' });
    const fmt = d.date.toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
    g.append(el('title', {}, d.total ? `${fmt}: ${d.total} powtórek, w tym ${d.again} „Nie wiem”` : `${fmt}: bez nauki`));
    g.append(el('rect', { x, y: pad.t, width: bw, height: ih, class: 'hit' })); // cała kolumna reaguje na najechanie
    if (d.total) {
      const h = Math.max(2, (d.total / top) * ih);
      // zaokrąglona góra, płaski dół przy osi
      const w = Math.max(2, bw - 3), x0 = x + 1.5, r = Math.min(4, w / 2, h), y0 = pad.t + ih - h;
      g.append(el('path', { class: 'fill', d: `M${x0},${pad.t + ih}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + w - r}Q${x0 + w},${y0} ${x0 + w},${y0 + r}V${pad.t + ih}Z` }));
    }
    if (i % 7 === 2 || i === days.length - 1) {
      g.append(el('text', { x: x + bw / 2, y: H - 4, 'text-anchor': 'middle', class: 'tick' }, i === days.length - 1 ? 'dziś' : d.date.toLocaleDateString('pl-PL', { day: 'numeric', month: 'numeric' })));
    }
    svg.append(g);
  });
  return svg;
}
