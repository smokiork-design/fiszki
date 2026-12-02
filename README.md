# Fiszki

Prosta aplikacja PWA do nauki z fiszek. Działa offline, na Windows i na iPhonie, z jednego kodu w TypeScript.

## Co już działa
- Talie i karty (przód i tył), usuwanie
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
Wrzuć plik CSV do `public/talie/` i dopisz go do `public/talie/index.json`. Po wypchnięciu na `main` talia pojawi się w sekcji „Gotowe talie”.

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
