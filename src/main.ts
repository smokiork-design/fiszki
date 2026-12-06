import './style.css';
import { db, deleteDeck, listDecks, listCards, countCards, addDeck, addCards, deleteCard, addBuiltinDeck, hasDeckUid, setOnChange, setDeckArchived, setDeckExam, type Card, type Deck } from './db';
import { settings, syncNow, exportFile, importFile } from './sync';
import { answer, grades, preview } from './srs';
import { parseCsv } from './csv';
import { todayCards, examPlan, examActive, daysLeft, dayKey, parseDay, plural } from './exam';
import { rich, hasRich, loadKatex, absolutizeImages } from './rich';
import { computeStats, reviewChart } from './stats';
import { initTheme, cycleTheme } from './theme';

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
  else if (page === 'stats') await statsView();
  else await homeView();
  if (gen === renderGen) root.replaceChildren(target);
}
window.addEventListener('hashchange', route);

// ---------- Lista talii ----------
async function homeView() {
  const app = view; // widok przypięty do tego renderowania
  const decks = await listDecks();
  const stats = await Promise.all(decks.map(d => Promise.all([countCards(d.id!), todayCards(d).then(c => c.length)])));
  const active = h('ul', { className: 'list' });
  const archived = h('ul', { className: 'list' });
  let dueTotal = 0, archivedCount = 0;
  decks.forEach((d, i) => {
    const [total, due] = stats[i];
    // Talia odłożona: bez powtórek na liście i bez wliczania do dzisiejszej sumy
    if (d.archived) { archivedCount++; archived.append(deckRow(d, total, due, true)); }
    else { dueTotal += due; active.append(deckRow(d, total, due, false)); }
  });
  const input = h('input', { placeholder: 'Nazwa nowej talii, np. Analiza matematyczna', required: true });
  const form = h('form', { className: 'row' }, input, h('button', {}, 'Dodaj talię'));
  form.onsubmit = async e => {
    e.preventDefault();
    await addDeck(input.value.trim());
    route();
  };
  const activeCount = decks.length - archivedCount;
  const streak = (await computeStats()).streak;
  app.append(
    h('h1', {}, 'Twoje talie', streak ? h('a', { href: '#/stats', className: 'streak', title: 'Seria dni nauki z rzędu' }, `🔥 ${streak} ${plural(streak, 'dzień', 'dni', 'dni')}`) : ''),
    activeCount ? h('p', { className: 'muted' }, dueTotal ? `Dziś do powtórki: ${dueTotal} kart` : 'Na dziś wszystko powtórzone ✓') : '',
    activeCount ? active : h('p', { className: 'muted' }, decks.length ? 'Wszystkie talie są odłożone. Przywróć którąś poniżej.' : 'Nie masz jeszcze żadnej talii.'),
    form,
  );
  if (archivedCount) app.append(h('details', { className: 'archived' },
    h('summary', {}, `Nieużywane teraz (${archivedCount})`),
    h('p', { className: 'muted' }, 'Karty i postępy zostają zapisane. Przywróć talię, gdy znów będziesz się z niej uczyć.'),
    archived));
  // Lista gotowych talii dociąga się z sieci w tle, żeby nie blokować ekranu startowego
  const ready = h('div');
  app.append(ready);
  void builtinSection(ready);
}

function deckRow(d: Deck, total: number, due: number, isArchived: boolean) {
  const toggle = h('button', { className: 'ghost', title: isArchived ? 'Przywróć do aktywnych' : 'Odłóż do nieużywanych' }, isArchived ? 'Przywróć' : 'Odłóż');
  toggle.onclick = async () => { await setDeckArchived(d.id!, !isArchived); route(); };
  const status = isArchived ? h('span', { className: 'muted' }, due ? `${due} czeka` : '')
    : due ? h('a', { href: `#/review/${d.id}`, className: 'badge' }, `${due} do powtórki`) : h('span', { className: 'muted' }, 'gotowe ✓');
  const exam = !isArchived && examActive(d) ? h('small', { className: 'exam-tag' }, ` · 🎯 kolokwium za ${daysLeft(d.examDate!)} ${plural(daysLeft(d.examDate!), 'dzień', 'dni', 'dni')}`) : '';
  return h('li', {}, h('a', { href: `#/deck/${d.id}`, className: 'grow' }, d.name, h('small', {}, ` ${total} kart`), exam), status, toggle);
}

// ---------- Talia: karty, dodawanie, import ----------
async function deckView(deckId: number) {
  const app = view; // widok przypięty do tego renderowania
  const deck = await db.decks.get(deckId);
  if (!deck || deck.deleted) { location.hash = '#/'; return; }
  const cards = (await listCards(deckId)).sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  const due = (await todayCards(deck)).length;

  const front = h('textarea', { placeholder: 'Przód (pytanie). Wzory: $R = \\rho \\frac{l}{S}$', required: true, rows: 2 });
  const back = h('textarea', { placeholder: 'Tył (odpowiedź). Obrazek: ![schemat](https://…/obwod.png)', required: true, rows: 3 });
  // podgląd pojawia się, gdy w karcie jest wzór albo obrazek
  const previewBox = h('div', { className: 'card preview', hidden: true });
  const updatePreview = () => {
    const show = hasRich(front.value) || hasRich(back.value);
    previewBox.hidden = !show;
    if (show) previewBox.replaceChildren(h('small', {}, 'Podgląd'), rich(front.value), h('hr'), rich(back.value));
  };
  front.oninput = back.oninput = updatePreview;
  const submit = h('button', {}, 'Dodaj kartę');
  const form = h('form', { className: 'stack' }, front, back, previewBox, submit);
  // Ctrl+Enter (Cmd+Enter na Macu) dodaje kartę bez sięgania po myszkę
  form.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } };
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
    const q = rich(c.front); q.classList.add('front');
    const a = rich(c.back); a.classList.add('muted');
    list.append(h('li', {}, h('div', { className: 'grow' }, q, a), del));
  }

  const archive = h('button', { className: 'ghost' }, deck.archived ? 'Przywróć do aktywnych talii' : 'Odłóż do nieużywanych');
  archive.onclick = async () => { await setDeckArchived(deckId, !deck.archived); route(); };

  const delDeck = h('button', { className: 'ghost danger' }, 'Usuń talię');
  delDeck.onclick = async () => { if (confirm(`Usunąć talię „${deck.name}” i wszystkie karty?`)) { await deleteDeck(deckId); location.hash = '#/'; } };

  app.append(
    h('h1', {}, deck.name),
    deck.archived ? h('p', { className: 'muted' }, 'Ta talia jest odłożona do nieużywanych. Możesz ją powtarzać, ale nie liczy się do dzisiejszych powtórek.') : '',
    due ? h('a', { href: `#/review/${deckId}`, className: 'button big', title: 'Klawisz R' }, `Powtórz ${due} kart`) : h('p', { className: 'muted' }, 'Na dziś wszystko powtórzone.'),
    await examSection(deck),
    h('h2', {}, 'Nowa karta'), form,
    h('details', {}, h('summary', {}, 'Import z CSV'),
      h('p', { className: 'muted' }, 'Dwie kolumny: przód i tył. Separator: przecinek, średnik lub tabulator (eksport z Anki „Notes in Plain Text” też działa). Wzory LaTeX wpisuj między $…$; pole ze wzorem zawierającym przecinek weź w cudzysłów.'), file),
    h('h2', {}, `Karty (${cards.length})`), list, h('div', { className: 'row actions' }, archive, delDeck),
  );
}

// ---------- Powtórka ----------
async function reviewView(deckId: number) {
  const app = view; // widok przypięty do tego renderowania
  const deck = await db.decks.get(deckId);
  if (!deck || deck.deleted) { location.hash = '#/'; return; }
  let extra = 0; // nowe karty dobrane ponad plan kolokwium
  let queue: Card[] = (await todayCards(deck)).sort(() => Math.random() - 0.5);
  let done = 0;
  const myHash = location.hash;

  const show = async () => {
    // Karty z oceną "Nie wiem" wracają po kilku minutach: dociągamy je do kolejki
    if (!queue.length) queue = await todayCards(deck, extra);
    app.replaceChildren();
    const card = queue.shift();
    if (!card) {
      const plan = await examPlan(deck);
      const more = plan && plan.newLeft ? Math.min(plan.newLeft, Math.max(5, plan.quota)) : 0;
      const moreBtn = h('button', { className: 'ghost' }, `Dobierz ${more} nowych kart ponad plan`);
      moreBtn.onclick = async () => { extra += more; queue = await todayCards(deck, extra); show(); };
      app.append(h('h1', {}, 'Koniec na teraz 🎉'), h('p', {}, `Powtórzone karty: ${done}.`),
        plan ? h('p', { className: 'muted' }, `Plan na kolokwium wykonany na dziś. Zostało ${plan.newLeft} nowych kart na ${plan.daysLeft} ${plural(plan.daysLeft, 'dzień', 'dni', 'dni')}.`) : '',
        h('div', { className: 'row' }, h('a', { href: '#/', className: 'button' }, 'Wróć do talii'), more ? moreBtn : ''));
      return;
    }
    const answerBox = h('div', { className: 'answer', hidden: true }, rich(card.back));
    const buttons = h('div', { className: 'grades', hidden: true });
    const p = preview(card, deck);
    grades.forEach((g, i) => {
      const b = h('button', { className: g.cls, title: `Klawisz ${i + 1}` }, g.label, h('small', {}, p[g.grade]));
      b.onclick = async () => { buttons.querySelectorAll('button').forEach(x => (x.disabled = true)); await answer(card, g.grade, deck); done++; show(); };
      buttons.append(b);
    });
    const reveal = h('button', { className: 'big reveal' }, 'Pokaż odpowiedź');
    reveal.onclick = () => { answerBox.hidden = false; buttons.hidden = false; reveal.remove(); };
    const q = rich(card.front); q.classList.add('question');
    app.append(
      h('p', { className: 'muted' }, `${deck.name} · zostało ${queue.length + 1}`),
      h('div', { className: 'card' }, q, answerBox),
      reveal, buttons,
      h('p', { className: 'keys-hint' }, 'Spacja: pokaż odpowiedź · 1–4: ocena · Esc: wyjście · ?: wszystkie skróty'),
    );
  };
  // Skróty klawiszowe na komputerze: spacja/Enter = pokaż, 1-4 = ocena, Esc = wyjście
  const onKey = (e: KeyboardEvent) => {
    if (location.hash !== myHash || !app.isConnected) { removeEventListener('keydown', onKey); return; }
    if (typing(e)) return;
    const btns = app.querySelectorAll<HTMLButtonElement>('.grades button');
    const shown = btns[0] && !btns[0].closest('[hidden]');
    if ((e.key === ' ' || e.key === 'Enter') && !shown) { app.querySelector<HTMLButtonElement>('button.reveal')?.click(); e.preventDefault(); }
    else if (/^[1-4]$/.test(e.key) && shown) btns[Number(e.key) - 1]?.click();
    else if (e.key === 'Escape') location.hash = `#/deck/${deckId}`;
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
        const rows = parseCsv(await res.text()).map(([f, b]) => [absolutizeImages(f, it.url), absolutizeImages(b, it.url)] as [string, string]);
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

// ---------- Tryb przed kolokwium ----------
async function examSection(deck: Deck) {
  const plan = await examPlan(deck);
  const date = h('input', { type: 'date', value: deck.examDate ?? '', min: dayKey(Date.now()) });
  const save = h('button', {}, deck.examDate ? 'Zmień datę' : 'Ustaw');
  const clear = h('button', { type: 'button', className: 'ghost' }, 'Usuń termin');
  clear.onclick = async () => { await setDeckExam(deck.id!, ''); route(); };
  const form = h('form', { className: 'row exam-form' }, date, save);
  form.onsubmit = async e => {
    e.preventDefault();
    if (!date.value) return;
    await setDeckExam(deck.id!, date.value);
    route();
  };
  const box = h('details', { className: 'exam', open: !!plan },
    h('summary', {}, plan ? `🎯 Kolokwium za ${plan.daysLeft} ${plural(plan.daysLeft, 'dzień', 'dni', 'dni')}` : '🎯 Tryb przed kolokwium'));
  if (plan) {
    const pct = plan.total ? Math.round((plan.learned / plan.total) * 100) : 100;
    const todayNew = Math.max(0, plan.quota - plan.newToday);
    const bar = h('span');
    bar.style.width = `${pct}%`;
    box.append(
      h('div', { className: 'progress', title: `${pct}% talii przerobione` }, bar),
      h('p', {}, plan.newLeft
        ? `Przerobione ${plan.learned} z ${plan.total} kart. Plan: około ${plan.quota} ${plural(plan.quota, 'nowa karta', 'nowe karty', 'nowych kart')} dziennie` + (todayNew ? `, dziś zostało jeszcze ${todayNew}.` : ', dzisiejsza porcja zrobiona ✓')
        : 'Cała talia przerobiona ✓ Do egzaminu zostają powtórki, a karty, które wypadałyby po egzaminie, wrócą w ostatnich dniach przed nim.'),
      h('p', { className: 'muted' }, `Data: ${new Date(parseDay(deck.examDate!)).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' })}.`),
    );
  } else {
    if (deck.examDate) box.append(h('p', { className: 'muted' }, 'Termin kolokwium minął. Ustaw nowy albo usuń termin, żeby wrócić do zwykłych powtórek.'));
    box.append(h('p', { className: 'muted' }, 'Podaj datę egzaminu, a aplikacja rozłoży nowe karty na dni, które zostały, i dopilnuje, żeby żadna powtórka nie wypadła po egzaminie.'));
  }
  box.append(form, deck.examDate ? clear : '');
  return box;
}

// ---------- Statystyki ----------
async function statsView() {
  const app = view;
  const s = await computeStats();
  const tile = (value: string, label: string, title = '') => h('div', { className: 'tile', title }, h('b', {}, value), h('small', {}, label));
  const hardest = h('ul', { className: 'list cards' });
  for (const x of s.hardest) {
    const q = rich(x.card.front); q.classList.add('front');
    const a = rich(x.card.back); a.classList.add('muted');
    hardest.append(h('li', {},
      h('div', { className: 'grow' }, q, a, h('small', {}, h('a', { href: `#/deck/${x.deck.id}` }, x.deck.name), ` · zapomniana ${x.lapses}×, „Nie wiem” ${x.again}×`))));
  }
  app.append(
    h('h1', {}, 'Statystyki'),
    h('div', { className: 'tiles' },
      tile(`🔥 ${s.streak}`, `${plural(s.streak, 'dzień', 'dni', 'dni')} z rzędu`, s.studiedToday || !s.streak ? '' : 'Powtórz coś dzisiaj, żeby nie przerwać serii'),
      tile(String(s.best), 'najdłuższa seria'),
      tile(String(s.today), 'powtórek dziś'),
      tile(s.retention30 === null ? '–' : `${Math.round(s.retention30 * 100)}%`, 'trafność, 30 dni', 'Odsetek ocen innych niż „Nie wiem” w ostatnich 30 dniach'),
    ),
    !s.studiedToday && s.streak ? h('p', { className: 'muted' }, 'Dziś jeszcze bez powtórek. Powtórz choć jedną kartę, żeby utrzymać serię.') : '',
    h('h2', {}, 'Powtórki dziennie, ostatnie 30 dni'),
    s.totalReviews ? reviewChart(s.days) : h('p', { className: 'muted' }, 'Brak historii. Wykres pojawi się po pierwszych powtórkach.'),
    h('h2', {}, 'Najtrudniejsze karty'),
    s.hardest.length ? hardest : h('p', { className: 'muted' }, 'Na razie żadna karta nie sprawia problemów.'),
    h('p', { className: 'muted' }, `Wszystkich powtórek: ${s.totalReviews}. Historia synchronizuje się przez Gist razem z kartami.`),
  );
}

// ---------- Skróty klawiszowe ----------
const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return e.ctrlKey || e.metaKey || e.altKey || !!t?.closest('input, textarea, select, [contenteditable]');
};

const SHORTCUTS: [string, string][] = [
  ['Spacja / Enter', 'pokaż odpowiedź (w powtórce)'], ['1 2 3 4', 'Nie wiem / Trudne / Dobrze / Łatwe'],
  ['Esc', 'wyjście z powtórki, zamknięcie okna'], ['R', 'zacznij powtórkę talii'], ['N', 'nowa karta w talii'],
  ['Ctrl+Enter', 'dodaj kartę z formularza'], ['H', 'lista talii'], ['S', 'statystyki'], ['D', 'motyw: auto / jasny / ciemny'], ['?', 'ta lista'],
];
function showHelp() {
  if (document.querySelector('dialog.help')) return;
  const dlg = h('dialog', { className: 'help' },
    h('h2', {}, 'Skróty klawiszowe'),
    h('table', {}, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))),
    h('form', { method: 'dialog' }, h('button', {}, 'Zamknij')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

addEventListener('keydown', e => {
  if (typing(e) || document.querySelector('dialog[open]')) return;
  const [, page, id] = location.hash.split('/');
  const k = e.key.toLowerCase();
  if (e.key === '?') showHelp();
  else if (k === 'd') cycleTheme();
  else if (k === 's') location.hash = '#/stats';
  else if (k === 'h') location.hash = '#/';
  else if (page === 'deck' && id && k === 'r') root.querySelector<HTMLAnchorElement>('a.big')?.click();
  else if (page === 'deck' && id && k === 'n') { root.querySelector<HTMLTextAreaElement>('textarea')?.focus(); e.preventDefault(); }
  else if (page === 'stats' && e.key === 'Escape') history.back();
});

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

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // updateViaCache: 'none' sprawdza nowy sw.js z pominięciem cache przeglądarki
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    // przy powrocie do aplikacji (ważne na iPhonie, gdzie PWA rzadko się zamyka) szukamy nowej wersji
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void reg.update(); });
  });
  // Nowa wersja przejęła stronę: przeładowujemy, ale nie w trakcie powtórki ani pisania karty
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    const busy = () => location.hash.startsWith('#/review') || [...document.querySelectorAll<HTMLInputElement>('textarea, input:not([type])')].some(el => el.value.trim());
    const go = () => { if (!busy()) { reloading = true; location.reload(); } };
    go();
    if (!reloading) addEventListener('hashchange', go);
  });
}
navigator.storage?.persist?.(); // prośba, by przeglądarka nie czyściła danych
initTheme();
route();
// KaTeX wczytujemy w tle od razu, żeby wzory działały też później bez internetu
setTimeout(() => void loadKatex(), 500);
runSync();
