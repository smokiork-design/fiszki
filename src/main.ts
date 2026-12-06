import './style.css';
import { db, dueCards, deleteDeck, listDecks, listCards, countCards, addDeck, addCards, deleteCard, addBuiltinDeck, hasDeckUid, setOnChange, type Card } from './db';
import { settings, syncNow, exportFile, importFile } from './sync';
import { answer, grades, preview } from './srs';
import { parseCsv } from './csv';

const root = document.getElementById('app')!;
let view: HTMLElement = root;
let renderGen = 0;

// Mały helper do budowania DOM bez innerHTML (bez ryzyka XSS z treści kart)
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  Object.assign(el, props);
  el.append(...children);
  return el;
}

async function route() {
  const [, page, id] = location.hash.split('/');
  // Widok budujemy poza ekranem i podmieniamy na końcu; starsze, wolniejsze renderowania są pomijane
  const gen = ++renderGen;
  view = document.createElement('div');
  const target = view;
  if (page === 'deck' && id) await deckView(Number(id));
  else if (page === 'review' && id) await reviewView(Number(id));
  else if (page === 'sync') await syncView();
  else await homeView();
  if (gen === renderGen) root.replaceChildren(target);
}
window.addEventListener('hashchange', route);

// ---------- Lista talii ----------
async function homeView() {
  const app = view; // widok przypięty do tego renderowania
  const decks = await listDecks();
  const list = h('ul', { className: 'list' });
  for (const d of decks) {
    const [total, due] = await Promise.all([
      countCards(d.id!),
      dueCards(d.id!).then(c => c.length),
    ]);
    list.append(h('li', {},
      h('a', { href: `#/deck/${d.id}`, className: 'grow' }, d.name, h('small', {}, ` ${total} kart`)),
      due ? h('a', { href: `#/review/${d.id}`, className: 'badge' }, `${due} do powtórki`) : h('span', { className: 'muted' }, 'gotowe ✓'),
    ));
  }
  const input = h('input', { placeholder: 'Nazwa nowej talii, np. Analiza matematyczna', required: true });
  const form = h('form', { className: 'row' }, input, h('button', {}, 'Dodaj talię'));
  form.onsubmit = async e => {
    e.preventDefault();
    await addDeck(input.value.trim());
    route();
  };
  app.append(h('h1', {}, 'Twoje talie'), decks.length ? list : h('p', { className: 'muted' }, 'Nie masz jeszcze żadnej talii.'), form);
  // Lista gotowych talii dociąga się z sieci w tle, żeby nie blokować ekranu startowego
  const ready = h('div');
  app.append(ready);
  void builtinSection(ready);
}

// ---------- Talia: karty, dodawanie, import ----------
async function deckView(deckId: number) {
  const app = view; // widok przypięty do tego renderowania
  const deck = await db.decks.get(deckId);
  if (!deck || deck.deleted) { location.hash = '#/'; return; }
  const cards = (await listCards(deckId)).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  const due = (await dueCards(deckId)).length;

  const front = h('textarea', { placeholder: 'Przód (pytanie)', required: true, rows: 2 });
  const back = h('textarea', { placeholder: 'Tył (odpowiedź)', required: true, rows: 3 });
  const form = h('form', { className: 'stack' }, front, back, h('button', {}, 'Dodaj kartę'));
  form.onsubmit = async e => {
    e.preventDefault();
    await addCards(deckId, [[front.value.trim(), back.value.trim()]]);
    await route();
    (document.querySelector('textarea') as HTMLTextAreaElement | null)?.focus();
  };

  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt' });
  file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    const rows = parseCsv(await f.text());
    await addCards(deckId, rows);
    alert(`Zaimportowano ${rows.length} kart.`);
    route();
  };

  const list = h('ul', { className: 'list cards' });
  for (const c of cards) {
    const del = h('button', { className: 'ghost', title: 'Usuń' }, '✕');
    del.onclick = async () => { if (confirm('Usunąć kartę?')) { await deleteCard(c.id!); route(); } };
    list.append(h('li', {}, h('div', { className: 'grow' }, h('b', {}, c.front), h('div', { className: 'muted' }, c.back)), del));
  }

  const delDeck = h('button', { className: 'ghost danger' }, 'Usuń talię');
  delDeck.onclick = async () => { if (confirm(`Usunąć talię „${deck.name}” i wszystkie karty?`)) { await deleteDeck(deckId); location.hash = '#/'; } };

  app.append(
    h('h1', {}, deck.name),
    due ? h('a', { href: `#/review/${deckId}`, className: 'button big' }, `Powtórz ${due} kart`) : h('p', { className: 'muted' }, 'Na dziś wszystko powtórzone.'),
    h('h2', {}, 'Nowa karta'), form,
    h('details', {}, h('summary', {}, 'Import z CSV'),
      h('p', { className: 'muted' }, 'Dwie kolumny: przód i tył. Separator: przecinek, średnik lub tabulator (eksport z Anki „Notes in Plain Text” też działa).'), file),
    h('h2', {}, `Karty (${cards.length})`), list, delDeck,
  );
}

// ---------- Powtórka ----------
async function reviewView(deckId: number) {
  const app = view; // widok przypięty do tego renderowania
  const deck = await db.decks.get(deckId);
  let queue: Card[] = (await dueCards(deckId)).sort(() => Math.random() - 0.5);
  let done = 0;

  const show = async () => {
    app.replaceChildren();
    // Karty z oceną "Nie wiem" wracają po kilku minutach: dociągamy je do kolejki
    if (!queue.length) queue = await dueCards(deckId);
    const card = queue.shift();
    if (!card) {
      app.append(h('h1', {}, 'Koniec na teraz 🎉'), h('p', {}, `Powtórzone karty: ${done}.`), h('a', { href: '#/', className: 'button' }, 'Wróć do talii'));
      return;
    }
    const answerBox = h('div', { className: 'answer', hidden: true }, card.back);
    const buttons = h('div', { className: 'grades', hidden: true });
    const p = preview(card);
    for (const g of grades) {
      const b = h('button', { className: g.cls }, g.label, h('small', {}, p[g.grade]));
      b.onclick = async () => { await answer(card, g.grade); done++; show(); };
      buttons.append(b);
    }
    const reveal = h('button', { className: 'big' }, 'Pokaż odpowiedź');
    reveal.onclick = () => { answerBox.hidden = false; buttons.hidden = false; reveal.remove(); };
    app.append(
      h('p', { className: 'muted' }, `${deck?.name ?? ''} · zostało ${queue.length + 1}`),
      h('div', { className: 'card' }, h('div', { className: 'question' }, card.front), answerBox),
      reveal, buttons,
    );
  };
  // Skróty klawiszowe na komputerze: spacja = pokaż, 1-4 = ocena
  const onKey = (e: KeyboardEvent) => {
    if (!location.hash.startsWith('#/review')) { removeEventListener('keydown', onKey); return; }
    const btns = app.querySelectorAll<HTMLButtonElement>('.grades button');
    if (e.key === ' ') { app.querySelector<HTMLButtonElement>('button.big')?.click(); e.preventDefault(); }
    else if (/^[1-4]$/.test(e.key) && !btns[0]?.closest('[hidden]')) btns[Number(e.key) - 1]?.click();
  };
  addEventListener('keydown', onKey);
  show();
}

// ---------- Gotowe talie: wbudowane w aplikację i publikowane na żywo ----------
// Talie na gałęzi `talie` w repozytorium są czytane prosto z GitHuba przy każdym otwarciu
// listy, więc nowa talia pojawia się w aplikacji bez merge'a i bez nowego wdrożenia.
const LIVE_DECKS = 'https://raw.githubusercontent.com/smokiork-design/fiszki/talie/';
type DeckItem = { id: string; name: string; file: string };

async function fetchDeckList(base: string, live: boolean): Promise<(DeckItem & { url: string })[]> {
  try {
    const url = live ? `${base}index.json?t=${Date.now()}` : `${base}index.json`;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return [];
    const items: DeckItem[] = await res.json();
    return items.filter(it => it?.id && it.name && it.file).map(it => ({ ...it, url: new URL(it.file, new URL(base, location.href)).href }));
  } catch { return []; }
}

async function builtinSection(app: HTMLElement) {
  const [local, live] = await Promise.all([fetchDeckList('./talie/', false), fetchDeckList(LIVE_DECKS, true)]);
  const items = new Map<string, DeckItem & { url: string }>();
  for (const it of [...local, ...live]) if (!items.has(it.id)) items.set(it.id, it);
  const missing = [];
  for (const it of items.values()) if (!(await hasDeckUid(`builtin:${it.id}`))) missing.push(it);
  if (!missing.length) return;
  const list = h('ul', { className: 'list' });
  for (const it of missing) {
    const add = h('button', {}, 'Dodaj');
    add.onclick = async () => {
      add.disabled = true;
      try {
        const res = await fetch(it.url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rows = parseCsv(await res.text());
        const id = await addBuiltinDeck(it.id, it.name, rows);
        location.hash = `#/deck/${id}`;
      } catch (e) {
        add.disabled = false;
        alert(`Nie udało się pobrać talii (${(e as Error).message}). Sprawdź internet.`);
      }
    };
    list.append(h('li', {}, h('span', { className: 'grow' }, it.name), add));
  }
  app.append(h('h2', {}, 'Gotowe talie'), list);
}

// ---------- Synchronizacja ----------
async function syncView() {
  const app = view; // widok przypięty do tego renderowania
  const status = h('p', { className: 'muted' });
  const showStatus = () => {
    status.textContent = !settings.token ? 'Synchronizacja wyłączona.'
      : settings.lastSync ? `Ostatnia synchronizacja: ${new Date(settings.lastSync).toLocaleString('pl-PL')}` : 'Jeszcze nie zsynchronizowano.';
  };
  showStatus();

  const token = h('input', { type: 'password', placeholder: 'ghp_… (token GitHub z uprawnieniem gist)', value: settings.token, autocomplete: 'off' });
  const save = h('button', {}, settings.token ? 'Zapisz i synchronizuj' : 'Włącz synchronizację');
  const form = h('form', { className: 'stack' }, token, save);
  form.onsubmit = async e => {
    e.preventDefault();
    settings.token = token.value.trim();
    await runSync(status);
  };
  const now = h('button', { className: 'ghost' }, 'Synchronizuj teraz');
  now.onclick = () => runSync(status);
  const off = h('button', { className: 'ghost danger' }, 'Wyłącz na tym urządzeniu');
  off.onclick = () => { settings.token = ''; token.value = ''; showStatus(); };

  const exp = h('button', { className: 'ghost' }, 'Pobierz kopię (plik JSON)');
  exp.onclick = async () => {
    const a = h('a', { href: URL.createObjectURL(await exportFile()), download: `fiszki-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
  };
  const imp = h('input', { type: 'file', accept: '.json,application/json' });
  imp.onchange = async () => {
    const f = imp.files?.[0]; if (!f) return;
    try { await importFile(await f.text()); alert('Przywrócono dane z kopii.'); } catch (e) { alert((e as Error).message); }
  };

  app.append(
    h('h1', {}, 'Synchronizacja'),
    h('p', {}, 'Talie i postępy synchronizują się przez prywatny Gist na Twoim koncie GitHub. Na każdym urządzeniu wklej ten sam token.'),
    h('ol', { className: 'muted' },
      h('li', {}, 'Otwórz ', h('a', { href: 'https://github.com/settings/tokens/new?scopes=gist&description=Fiszki', target: '_blank', rel: 'noopener' }, 'tworzenie tokenu na GitHubie'), '.'),
      h('li', {}, 'Zaznaczone powinno być tylko „gist”. Ustaw ważność (np. „No expiration” albo rok) i kliknij „Generate token”.'),
      h('li', {}, 'Skopiuj token i wklej go poniżej, na komputerze i na telefonie.'),
    ),
    form, status, h('div', { className: 'row' }, now, off),
    h('h2', {}, 'Kopia zapasowa'), h('p', { className: 'muted' }, 'Działa bez GitHuba: zapisz plik i wczytaj go na innym urządzeniu.'),
    exp, h('p', {}, imp),
  );
}

async function runSync(status?: HTMLElement) {
  if (!settings.token) return;
  const dot = document.querySelector('.sync');
  dot?.classList.add('busy');
  try {
    const { changed } = await syncNow();
    dot?.classList.remove('err');
    if (status) status.textContent = `Zsynchronizowano: ${new Date().toLocaleString('pl-PL')}`;
    if (changed && !location.hash.startsWith('#/review') && !location.hash.startsWith('#/sync')) route();
  } catch (e) {
    dot?.classList.add('err');
    if (status) status.textContent = `Błąd: ${(e as Error).message}`;
    console.warn(e);
  } finally { dot?.classList.remove('busy'); }
}

// Synchronizuj po każdej zmianie (z opóźnieniem), przy otwarciu i po powrocie do aplikacji
let timer: number | undefined;
setOnChange(() => { clearTimeout(timer); timer = setTimeout(() => runSync(), 2000); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runSync(); });
addEventListener('online', () => runSync());

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js');
navigator.storage?.persist?.(); // prośba, by przeglądarka nie czyściła danych
route();
runSync();
