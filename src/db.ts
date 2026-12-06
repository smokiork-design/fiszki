import Dexie, { type Table } from 'dexie';
import { createEmptyCard, type Card as SrsState } from 'ts-fsrs';

// uid: stały identyfikator wspólny dla wszystkich urządzeń (id jest lokalne)
// updatedAt: kiedy rekord ostatnio zmieniono; przy synchronizacji wygrywa nowszy
// deleted: usunięcie jako znacznik, żeby inne urządzenia też się o nim dowiedziały
// archived: talia odłożona do „nieużywanych teraz” (karty i postępy zostają)
// examDate: dzień kolokwium (RRRR-MM-DD) albo '' / brak, gdy talia nie ma terminu
export interface Deck { id?: number; uid: string; name: string; createdAt: Date; updatedAt: number; deleted?: 0 | 1; archived?: 0 | 1; examDate?: string; }
export interface Card {
  id?: number;
  uid: string;
  deckId: number;
  front: string;
  back: string;
  srs: SrsState;
  due: number;
  createdAt: Date;
  updatedAt: number;
  deleted?: 0 | 1;
}
// Historia ocen: potrzebna do statystyk; uid pozwala scalać ją między urządzeniami
export interface Review { id?: number; uid: string; cardId: number; rating: number; at: Date; }

class FiszkiDB extends Dexie {
  decks!: Table<Deck, number>;
  cards!: Table<Card, number>;
  reviews!: Table<Review, number>;
  constructor() {
    super('fiszki');
    this.version(1).stores({
      decks: '++id, name',
      cards: '++id, deckId, [deckId+due]',
      reviews: '++id, cardId, at',
    });
    this.version(2).stores({
      decks: '++id, &uid, name, updatedAt',
      cards: '++id, &uid, deckId, [deckId+due], updatedAt',
    }).upgrade(async tx => {
      const now = Date.now();
      await tx.table('decks').toCollection().modify(d => { d.uid ??= uid(); d.updatedAt ??= now; d.deleted ??= 0; });
      await tx.table('cards').toCollection().modify(c => { c.uid ??= uid(); c.updatedAt ??= now; c.deleted ??= 0; });
    });
    this.version(3).stores({
      reviews: '++id, &uid, cardId, at',
    }).upgrade(async tx => {
      await tx.table('reviews').toCollection().modify(r => { r.uid ??= uid(); });
    });
  }
}
export const db = new FiszkiDB();

export const uid = () => crypto.randomUUID();
const live = <T extends { deleted?: 0 | 1 }>(x: T) => !x.deleted;

// Każda lokalna zmiana woła ten callback (synchronizacja się podpina)
let onChange = () => {};
export const setOnChange = (fn: () => void) => { onChange = fn; };
const changed = <T>(v: T) => { onChange(); return v; };

export const listDecks = () => db.decks.orderBy('name').filter(live).toArray();
export const listCards = (deckId: number) => db.cards.where('deckId').equals(deckId).filter(live).toArray();
export const countCards = (deckId: number) => db.cards.where('deckId').equals(deckId).filter(live).count();

export async function dueCards(deckId: number, now = Date.now()): Promise<Card[]> {
  return db.cards.where('[deckId+due]').between([deckId, Dexie.minKey], [deckId, now], true, true).filter(live).toArray();
}

export async function addDeck(name: string) {
  const now = Date.now();
  return changed(await db.decks.add({ uid: uid(), name, createdAt: new Date(now), updatedAt: now, deleted: 0 }));
}

export function newCard(deckId: number, front: string, back: string): Card {
  const srs = createEmptyCard(new Date());
  const now = Date.now();
  return { uid: uid(), deckId, front, back, srs, due: srs.due.getTime(), createdAt: new Date(now), updatedAt: now, deleted: 0 };
}

export async function addCards(deckId: number, pairs: [string, string][]) {
  return changed(await db.cards.bulkAdd(pairs.map(([f, b]) => newCard(deckId, f, b))));
}

export async function updateCard(id: number, patch: Partial<Card>) {
  return changed(await db.cards.update(id, { ...patch, updatedAt: Date.now() }));
}

export async function deleteCard(id: number) {
  return updateCard(id, { deleted: 1 });
}

export async function setDeckArchived(deckId: number, archived: boolean) {
  return changed(await db.decks.update(deckId, { archived: archived ? 1 : 0, updatedAt: Date.now() }));
}

export async function setDeckExam(deckId: number, examDate: string) {
  return changed(await db.decks.update(deckId, { examDate, updatedAt: Date.now() }));
}

export async function addReview(cardId: number, rating: number, at: Date) {
  return changed(await db.reviews.add({ uid: uid(), cardId, rating, at }));
}

export async function deleteDeck(deckId: number) {
  const now = Date.now();
  await db.transaction('rw', db.decks, db.cards, async () => {
    await db.cards.where('deckId').equals(deckId).modify({ deleted: 1, updatedAt: now });
    await db.decks.update(deckId, { deleted: 1, updatedAt: now });
  });
  changed(undefined);
}

/**
 * Dodaje gotową talię z deterministycznymi uid, więc dodanie jej na dwóch urządzeniach
 * nie tworzy duplikatów po synchronizacji.
 */
export async function addBuiltinDeck(id: string, name: string, pairs: [string, string][]) {
  const now = Date.now();
  const deckUid = `builtin:${id}`;
  const existing = await db.decks.where('uid').equals(deckUid).first();
  let deckId: number;
  if (existing) { deckId = existing.id!; await db.decks.update(deckId, { deleted: 0, archived: 0, name, updatedAt: now }); }
  else deckId = await db.decks.add({ uid: deckUid, name, createdAt: new Date(now), updatedAt: now, deleted: 0, archived: 0 });
  const have = new Set((await db.cards.where('deckId').equals(deckId).toArray()).map(c => c.uid));
  const fresh = pairs.map(([f, b], i) => ({ ...newCard(deckId, f, b), uid: `${deckUid}:${i}` })).filter(c => !have.has(c.uid));
  await db.cards.bulkAdd(fresh);
  // przywróć wcześniej usunięte karty tej talii
  await db.cards.where('deckId').equals(deckId).filter(c => c.deleted === 1).modify({ deleted: 0, updatedAt: now });
  changed(undefined);
  return deckId;
}
export const hasDeckUid = async (u: string) => !!(await db.decks.where('uid').equals(u).filter(live).first());
