/**
 * Synchronizacja przez prywatny (sekretny) Gist na koncie GitHub użytkownika.
 * Każde urządzenie: pobiera plik z Gista, scala go z lokalną bazą (nowszy updatedAt wygrywa),
 * zapisuje wynik lokalnie i z powrotem do Gista. Token trzymany tylko w localStorage.
 */
import { db, type Card, type Deck, type Review } from './db';

const FILE = 'fiszki-sync.json';
const DESC = 'Fiszki: dane synchronizacji (nie edytuj ręcznie)';
const API = 'https://api.github.com';

// archived i examDate są opcjonalne, bo starsze zrzuty (i kopie zapasowe) ich nie mają
export interface SyncDeck { uid: string; name: string; createdAt: number; updatedAt: number; deleted: 0 | 1; archived?: 0 | 1; examDate?: string; }
export interface SyncCard {
  uid: string; deckUid: string; front: string; back: string;
  srs: Card['srs']; createdAt: number; updatedAt: number; deleted: 0 | 1;
}
// Historia ocen w zwartej postaci [uid, uid karty, ocena, czas w ms], żeby Gist nie puchł.
// Oceny się nie zmieniają, więc scalanie to zwykła suma zbiorów.
export type SyncReview = [string, string, number, number];
export interface Snapshot { version: 1; decks: SyncDeck[]; cards: SyncCard[]; reviews?: SyncReview[]; }

export const settings = {
  get token() { return localStorage.getItem('sync.token') ?? ''; },
  set token(v: string) { v ? localStorage.setItem('sync.token', v) : localStorage.removeItem('sync.token'); localStorage.removeItem('sync.gist'); },
  get gistId() { return localStorage.getItem('sync.gist') ?? ''; },
  set gistId(v: string) { localStorage.setItem('sync.gist', v); },
  get lastSync() { return Number(localStorage.getItem('sync.last') ?? 0); },
  set lastSync(v: number) { localStorage.setItem('sync.last', String(v)); },
};

async function gh(path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { Authorization: `Bearer ${settings.token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', ...init.headers },
    cache: 'no-store',
  });
  if (res.status === 401) throw new Error('Token jest nieprawidłowy albo wygasł.');
  if (res.status === 403 || res.status === 404) throw new Error(`Brak dostępu do Gistów (HTTP ${res.status}). Sprawdź uprawnienie „gist” w tokenie.`);
  if (!res.ok) throw new Error(`GitHub odpowiedział błędem HTTP ${res.status}.`);
  return res.json();
}

async function findOrCreateGist(): Promise<string> {
  if (settings.gistId) return settings.gistId;
  for (let page = 1; page <= 10; page++) {
    const list: { id: string; files: Record<string, unknown> }[] = await gh(`/gists?per_page=100&page=${page}`);
    const hit = list.find(g => FILE in g.files);
    if (hit) return (settings.gistId = hit.id);
    if (list.length < 100) break;
  }
  const empty: Snapshot = { version: 1, decks: [], cards: [], reviews: [] };
  const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content: JSON.stringify(empty) } } }) });
  return (settings.gistId = g.id);
}

async function readRemote(id: string): Promise<Snapshot> {
  const g = await gh(`/gists/${id}`);
  const f = g.files?.[FILE];
  if (!f) return { version: 1, decks: [], cards: [] };
  // Duże pliki (>1 MB) API zwraca obcięte, wtedy trzeba pobrać raw_url
  const text = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content;
  return JSON.parse(text);
}

async function exportLocal(): Promise<Snapshot> {
  const [decks, cards, reviews] = await Promise.all([db.decks.toArray(), db.cards.toArray(), db.reviews.toArray()]);
  const deckUid = new Map(decks.map(d => [d.id!, d.uid]));
  const cardUid = new Map(cards.map(c => [c.id!, c.uid]));
  return {
    version: 1,
    decks: decks.map(d => ({ uid: d.uid, name: d.name, createdAt: +new Date(d.createdAt), updatedAt: d.updatedAt, deleted: d.deleted ?? 0, archived: d.archived ?? 0, examDate: d.examDate ?? '' })),
    cards: cards.filter(c => deckUid.has(c.deckId)).map(c => ({
      uid: c.uid, deckUid: deckUid.get(c.deckId)!, front: c.front, back: c.back, srs: c.srs,
      createdAt: +new Date(c.createdAt), updatedAt: c.updatedAt, deleted: c.deleted ?? 0,
    })),
    reviews: reviews.filter(r => cardUid.has(r.cardId)).map(r => [r.uid, cardUid.get(r.cardId)!, r.rating, +new Date(r.at)]),
  };
}

/** Scala dwa zrzuty: dla każdego uid wygrywa rekord z nowszym updatedAt. */
export function merge(a: Snapshot, b: Snapshot): Snapshot {
  const pick = <T extends { uid: string; updatedAt: number }>(x: T[], y: T[]) => {
    const m = new Map<string, T>();
    for (const r of [...x, ...y]) { const cur = m.get(r.uid); if (!cur || r.updatedAt > cur.updatedAt) m.set(r.uid, r); }
    return [...m.values()];
  };
  // brak pól archived/examDate (stary zrzut) traktujemy jak aktywną talię bez egzaminu, żeby zrzuty dało się porównać
  const norm = (d: SyncDeck[]) => d.map(x => ({ ...x, archived: x.archived ?? 0, examDate: x.examDate ?? '' }));
  const reviews = new Map<string, SyncReview>();
  for (const r of [...(a.reviews ?? []), ...(b.reviews ?? [])]) if (!reviews.has(r[0])) reviews.set(r[0], r);
  return { version: 1, decks: pick(norm(a.decks), norm(b.decks)), cards: pick(a.cards, b.cards), reviews: [...reviews.values()] };
}

/** Zapisuje scalony zrzut do lokalnej bazy (tylko rekordy, które się zmieniły). */
export async function applyLocal(s: Snapshot) {
  await db.transaction('rw', db.decks, db.cards, db.reviews, async () => {
    const localDecks = new Map((await db.decks.toArray()).map(d => [d.uid, d]));
    for (const d of s.decks) {
      const cur = localDecks.get(d.uid);
      if (cur && cur.updatedAt >= d.updatedAt) continue;
      const row: Deck = { uid: d.uid, name: d.name, createdAt: new Date(d.createdAt), updatedAt: d.updatedAt, deleted: d.deleted, archived: d.archived ?? 0, examDate: d.examDate ?? '' };
      if (cur) await db.decks.update(cur.id!, row); else localDecks.set(d.uid, { ...row, id: await db.decks.add(row) });
    }
    const localCards = new Map((await db.cards.toArray()).map(c => [c.uid, c]));
    for (const c of s.cards) {
      const cur = localCards.get(c.uid);
      if (cur && cur.updatedAt >= c.updatedAt) continue;
      const deck = localDecks.get(c.deckUid);
      if (!deck) continue;
      const srs = reviveSrs(c.srs);
      const row: Card = { uid: c.uid, deckId: deck.id!, front: c.front, back: c.back, srs, due: srs.due.getTime(), createdAt: new Date(c.createdAt), updatedAt: c.updatedAt, deleted: c.deleted };
      if (cur) await db.cards.update(cur.id!, row); else localCards.set(c.uid, { ...row, id: await db.cards.add(row) });
    }
    const haveReviews = new Set((await db.reviews.toArray()).map(r => r.uid));
    const fresh: Review[] = [];
    for (const [ruid, cuid, rating, at] of s.reviews ?? []) {
      const card = localCards.get(cuid);
      if (card && !haveReviews.has(ruid)) fresh.push({ uid: ruid, cardId: card.id!, rating, at: new Date(at) });
    }
    if (fresh.length) await db.reviews.bulkAdd(fresh);
  });
}

// JSON zamienia daty na tekst, a ts-fsrs potrzebuje obiektów Date
function reviveSrs(s: Card['srs']): Card['srs'] {
  return { ...s, due: new Date(s.due), last_review: s.last_review ? new Date(s.last_review) : undefined };
}

let running: Promise<{ changed: boolean }> | null = null;

/** Pełna synchronizacja. Zwraca changed=true, jeśli przyszły zmiany z innego urządzenia. */
export function syncNow(): Promise<{ changed: boolean }> {
  if (!settings.token) return Promise.resolve({ changed: false });
  return (running ??= (async () => {
    try {
      const id = await findOrCreateGist();
      const [remote, local] = await Promise.all([readRemote(id), exportLocal()]);
      const merged = merge(remote, local);
      const localJson = JSON.stringify(merge(local, local));
      const remoteChanged = JSON.stringify(merge(local, merged)) !== localJson;
      if (remoteChanged) await applyLocal(merged);
      if (JSON.stringify(merged) !== JSON.stringify(merge(remote, remote))) {
        await gh(`/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ files: { [FILE]: { content: JSON.stringify(merged) } } }) });
      }
      settings.lastSync = Date.now();
      return { changed: remoteChanged };
    } finally { running = null; }
  })());
}

/** Kopia zapasowa do pliku i przywracanie z pliku (działa też bez GitHuba). */
export async function exportFile(): Promise<Blob> {
  return new Blob([JSON.stringify(await exportLocal(), null, 1)], { type: 'application/json' });
}
export async function importFile(text: string) {
  const s: Snapshot = JSON.parse(text);
  if (!Array.isArray(s.decks) || !Array.isArray(s.cards)) throw new Error('To nie jest plik kopii Fiszek.');
  await applyLocal(merge(await exportLocal(), s));
}
