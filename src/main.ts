import './style.css';
import { db, newCard, dueCards, deleteDeck, type Card } from './db';
import { answer, grades, preview } from './srs';
import { parseCsv } from './csv';

const app = document.getElementById('app')!;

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
  const [, view, id] = location.hash.split('/');
  app.replaceChildren();
  if (view === 'deck' && id) await deckView(Number(id));
  else if (view === 'review' && id) await reviewView(Number(id));
  else await homeView();
}
window.addEventListener('hashchange', route);

// ---------- Lista talii ----------
async function homeView() {
  const decks = await db.decks.orderBy('name').toArray();
  const list = h('ul', { className: 'list' });
  for (const d of decks) {
    const [total, due] = await Promise.all([
      db.cards.where('deckId').equals(d.id!).count(),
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
    await db.decks.add({ name: input.value.trim(), createdAt: new Date() });
    route();
  };
  app.append(h('h1', {}, 'Twoje talie'), decks.length ? list : h('p', { className: 'muted' }, 'Nie masz jeszcze żadnej talii.'), form);
}

// ---------- Talia: karty, dodawanie, import ----------
async function deckView(deckId: number) {
  const deck = await db.decks.get(deckId);
  if (!deck) { location.hash = '#/'; return; }
  const cards = await db.cards.where('deckId').equals(deckId).reverse().sortBy('createdAt');
  const due = (await dueCards(deckId)).length;

  const front = h('textarea', { placeholder: 'Przód (pytanie)', required: true, rows: 2 });
  const back = h('textarea', { placeholder: 'Tył (odpowiedź)', required: true, rows: 3 });
  const form = h('form', { className: 'stack' }, front, back, h('button', {}, 'Dodaj kartę'));
  form.onsubmit = async e => {
    e.preventDefault();
    await db.cards.add(newCard(deckId, front.value.trim(), back.value.trim()));
    await route();
    (document.querySelector('textarea') as HTMLTextAreaElement | null)?.focus();
  };

  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt' });
  file.onchange = async () => {
    const f = file.files?.[0];
    if (!f) return;
    const rows = parseCsv(await f.text());
    await db.cards.bulkAdd(rows.map(([a, b]) => newCard(deckId, a, b)));
    alert(`Zaimportowano ${rows.length} kart.`);
    route();
  };

  const list = h('ul', { className: 'list cards' });
  for (const c of cards) {
    const del = h('button', { className: 'ghost', title: 'Usuń' }, '✕');
    del.onclick = async () => { if (confirm('Usunąć kartę?')) { await db.cards.delete(c.id!); route(); } };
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

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('./sw.js');
navigator.storage?.persist?.(); // prośba, by przeglądarka nie czyściła danych
route();
