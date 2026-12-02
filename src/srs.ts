import { fsrs, Rating, type Grade } from 'ts-fsrs';
import { db, type Card } from './db';

// enable_fuzz rozrzuca terminy, żeby karty dodane razem nie wracały w jeden dzień
const scheduler = fsrs({ request_retention: 0.9, enable_fuzz: true });

export const grades: { grade: Grade; label: string; cls: string }[] = [
  { grade: Rating.Again, label: 'Nie wiem', cls: 'again' },
  { grade: Rating.Hard, label: 'Trudne', cls: 'hard' },
  { grade: Rating.Good, label: 'Dobrze', cls: 'good' },
  { grade: Rating.Easy, label: 'Łatwe', cls: 'easy' },
];

/** Podgląd, za ile wróci karta przy każdej ocenie. */
export function preview(card: Card, now = new Date()): Record<number, string> {
  const r = scheduler.repeat(card.srs, now);
  const out: Record<number, string> = {};
  for (const g of grades) out[g.grade] = humanize(r[g.grade].card.due.getTime() - now.getTime());
  return out;
}

export async function answer(card: Card, grade: Grade, now = new Date()) {
  const { card: srs } = scheduler.next(card.srs, now, grade);
  await db.transaction('rw', db.cards, db.reviews, async () => {
    await db.cards.update(card.id!, { srs, due: srs.due.getTime() });
    await db.reviews.add({ cardId: card.id!, rating: grade, at: now });
  });
  return srs;
}

function humanize(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${Math.max(1, min)} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} godz.`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} d`;
  const m = Math.round(d / 30);
  return m < 12 ? `${m} mies.` : `${(d / 365).toFixed(1)} lat`;
}
