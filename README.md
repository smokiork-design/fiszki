# Fiszki

Prosta aplikacja PWA do nauki z fiszek. Działa offline, na Windows i na iPhonie, z jednego kodu w TypeScript.

## Co już działa
- Talie i karty (przód i tył), usuwanie
- Podział talii na aktywne i nieużywane teraz: przycisk „Odłóż” chowa talię do zwiniętej sekcji „Nieużywane teraz” (karty i postępy zostają, stan synchronizuje się przez Gist), „Przywróć” wraca ją na górę
- Powtórki z algorytmem FSRS (biblioteka `ts-fsrs`), podgląd terminu przy każdej ocenie
- Skróty na komputerze: spacja pokazuje odpowiedź, klawisze 1-4 to oceny
- Import z CSV/TSV (dwie kolumny; separator `,` `;` lub tab)
- Dane zapisane lokalnie w IndexedDB (biblioteka Dexie), praca offline przez service worker
- Synchronizacja między urządzeniami przez prywatny Gist na GitHubie (zakładka „Sync”), plus kopia zapasowa do pliku JSON
- Gotowe talie wbudowane w aplikację (`public/talie/`)

## Uruchomienie na komputerze
Potrzebny Node.js 20+.

```
npm install
npm run dev
```
Otwórz adres z terminala (np. http://localhost:5173).

## Instalacja na iPhonie i Windows
iPhone instaluje PWA tylko z adresu HTTPS, więc aplikację trzeba wrzucić na hosting. Najprościej GitHub Pages:
1. Utwórz repozytorium na GitHubie i wypchnij ten folder na gałąź `main`.
2. W repozytorium: Settings, Pages, Source: **GitHub Actions**. Workflow z `.github/workflows/pages.yml` zbuduje i opublikuje aplikację.
3. **iPhone:** otwórz adres w Safari, Udostępnij, „Do ekranu początkowego”.
4. **Windows:** otwórz adres w Edge lub Chrome i kliknij ikonę instalacji w pasku adresu.

## Synchronizacja
W aplikacji kliknij „Sync”, utwórz token GitHub z samym uprawnieniem `gist` i wklej go na każdym urządzeniu. Dane trafiają do jednego sekretnego Gista (`fiszki-sync.json`). Przy konflikcie wygrywa nowsza zmiana danej karty lub talii. Token jest przechowywany tylko lokalnie w przeglądarce.

## Dodawanie gotowych talii
Aplikacja bierze „Gotowe talie” z dwóch miejsc:

1. **Gałąź `talie` (na żywo).** Przy każdym otwarciu listy talii aplikacja pobiera
   `https://raw.githubusercontent.com/smokiork-design/fiszki/talie/index.json` i pliki CSV obok niego.
   Nowa talia pojawia się od razu po wypchnięciu na tę gałąź (najwyżej po kilku minutach cache GitHuba),
   bez merge'a i bez wdrożenia na Pages.
2. `public/talie/` na `main`: talie wbudowane w aplikację. Wymagają merge'a i wdrożenia.

### Jak opublikować nową talię na gałęzi `talie`
```
git fetch origin talie
git worktree add ../talie-br talie
cd ../talie-br
# 1. dodaj plik CSV: dwie kolumny (przód, tył), separator , ; lub tab
# 2. dopisz wpis do index.json: { "id": "unikalny-id", "name": "Nazwa talii", "file": "plik.csv" }
git add -A && git commit -m "Talia: …" && git push origin talie
```
Zasady: `id` musi być unikalne i stałe (po nim aplikacja rozpoznaje dodaną talię). Karty są numerowane
według kolejności wierszy, więc poprawiając talię dopisuj nowe karty na końcu pliku.

## Struktura
- `src/db.ts` model danych i baza (Dexie/IndexedDB)
- `src/srs.ts` harmonogram powtórek FSRS
- `src/csv.ts` parser importu
- `src/sync.ts` synchronizacja przez Gist i kopia zapasowa
- `src/main.ts` widoki: lista talii, talia, powtórka
- `public/` manifest, ikony, service worker

## Plan dalej
2. Markdown i wzory LaTeX na kartach, obrazki
3. Import z Anki (.apkg)
4. Generowanie kart przez AI z notatek i PDF-ów z wykładów
5. Statystyki i przypomnienia
