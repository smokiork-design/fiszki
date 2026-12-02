import Dexie, { type Table } from 'dexie';
import { createEmptyCard, type Card as SrsState } from 'ts-fsrs';

export interface Deck { id?: number; name: string; createdAt: Date; }
export interface Card {
  id?: number;
  deckId: number;
  front: string;
  back: string;
  srs: SrsState;   // stan algorytmu FSRS
  due: number;     // srs.due jako timestamp, do indeksu
  createdAt: Date;
}
export interface Review { id?: number; cardId: number; rating: number; at: Date; }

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
  }
}
export const db = new FiszkiDB();

export function newCard(deckId: number, front: string, back: string): Card {
  const srs = createEmptyCard(new Date());
  return { deckId, front, back, srs, due: srs.due.getTime(), createdAt: new Date() };
}

export async function dueCards(deckId: number, now = Date.now()): Promise<Card[]> {
  return db.cards.where('[deckId+due]').between([deckId, Dexie.minKey], [deckId, now], true, true).toArray();
}

export async function deleteDeck(deckId: number) {
  await db.transaction('rw', db.decks, db.cards, async () => {
    await db.cards.where('deckId').equals(deckId).delete();
    await db.decks.delete(deckId);
  });
}
