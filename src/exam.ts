/**
 * Tryb przed kolokwium. Talia z datą egzaminu:
 * 1. dawkuje nowe karty równo na dni, które zostały, tak żeby cała talia była przerobiona przed egzaminem,
 * 2. nie pozwala, żeby termin powtórki wypadł po egzaminie: taka karta wraca w ostatnich dniach przed nim.
 * Bez daty egzaminu wszystko działa jak dawniej (wszystkie nowe karty od razu).
 */
import { State } from 'ts-fsrs';
import { db, dueCards, listCards, type Card, type Deck } from './db';

const DAY = 86_400_000;
/** Ostatnie dni przed egzaminem, w których wracają karty z terminem po egzaminie. */
const FINAL_DAYS = 3;

/** Północ (czas lokalny) dnia, w którym jest `t`. */
export const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** '2026-12-20' → północ tego dnia w czasie lokalnym. */
export const parseDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };

/** Ile pełnych dni nauki zostało do egzaminu (dzisiaj liczy się jako dzień, dzień egzaminu nie). */
export function daysLeft(examDate: string, now = Date.now()) {
  return Math.round((parseDay(examDate) - startOfDay(now)) / DAY);
}

/** Czy talia ma aktywny tryb przed kolokwium (data w przyszłości). */
export const examActive = (deck?: Deck, now = Date.now()) => !!deck?.examDate && daysLeft(deck.examDate, now) > 0;

/**
 * Jeśli FSRS wyznaczył powtórkę po egzaminie, przesuwamy ją na losowy dzień z ostatnich FINAL_DAYS
 * przed egzaminem (losowo, żeby nie zwalić wszystkiego na ostatni wieczór).
 */
export function capForExam(due: number, examDate: string | undefined, now = Date.now()): number {
  if (!examDate || daysLeft(examDate, now) <= 0) return due;
  const exam = parseDay(examDate);
  if (due < exam) return due;
  const tomorrow = addDays(startOfDay(now), 1);
  const from = Math.max(tomorrow, addDays(exam, -FINAL_DAYS));
  const last = addDays(exam, -1);
  // dzień przed egzaminem to już ostatnia szansa: dalej zostawiamy termin z FSRS
  if (from > last) return due;
  const span = Math.round((last - from) / DAY) + 1;
  return addDays(from, Math.floor(Math.random() * span)) + 6 * 3600_000; // 6:00 rano
}

export interface ExamPlan {
  daysLeft: number;
  newLeft: number;      // nowe karty jeszcze nieprzerobione
  newToday: number;     // nowe karty zaczęte dzisiaj
  quota: number;        // ile nowych kart przypada na dzisiaj (łącznie z już zaczętymi)
  total: number;
  learned: number;      // karty, które już choć raz były powtarzane
}

/** Ile nowych kart zaczęto dzisiaj w tej talii (na podstawie historii ocen). */
async function newStartedToday(cards: Card[], now: number): Promise<number> {
  const ids = new Set(cards.map(c => c.id!));
  const today = await db.reviews.where('at').aboveOrEqual(new Date(startOfDay(now))).toArray();
  const touched = new Set(today.filter(r => ids.has(r.cardId)).map(r => r.cardId));
  let n = 0;
  for (const id of touched) {
    const first = await db.reviews.where('cardId').equals(id).sortBy('at');
    if (first[0] && +new Date(first[0].at) >= startOfDay(now)) n++;
  }
  return n;
}

export async function examPlan(deck: Deck, now = Date.now()): Promise<ExamPlan | null> {
  if (!examActive(deck, now)) return null;
  const cards = await listCards(deck.id!);
  const newLeft = cards.filter(c => c.srs.state === State.New).length;
  const newToday = await newStartedToday(cards, now);
  const left = daysLeft(deck.examDate!, now);
  // ostatni dzień przed egzaminem zostawiamy na powtórki, jeśli tylko jest na to czas
  const learningDays = left > 1 ? left - 1 : 1;
  const quota = Math.ceil((newLeft + newToday) / learningDays);
  return { daysLeft: left, newLeft, newToday, quota, total: cards.length, learned: cards.length - newLeft };
}

/**
 * Karty na dziś: wszystkie zaległe powtórki plus nowe karty w ramach dziennej porcji.
 * `extraNew` pozwala dobrać więcej nowych kart ponad plan.
 */
export async function todayCards(deck: Deck, extraNew = 0, now = Date.now()): Promise<Card[]> {
  const due = await dueCards(deck.id!, now);
  const plan = await examPlan(deck, now);
  if (!plan) return due;
  const reviews = due.filter(c => c.srs.state !== State.New);
  const allowed = Math.max(0, plan.quota - plan.newToday) + extraNew;
  // nowe karty w kolejności z pliku/dodania, żeby materiał szedł po kolei
  const fresh = due.filter(c => c.srs.state === State.New).sort((a, b) => a.id! - b.id!).slice(0, allowed);
  return [...reviews, ...fresh];
}

export const plural = (n: number, one: string, few: string, many: string) =>
  n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many;
