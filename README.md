# Fiszki

Prosta aplikacja PWA do nauki z fiszek. Działa offline, na Windows i na iPhonie, z jednego kodu w TypeScript.

## Co już działa
- Talie i karty (przód i tył), usuwanie
- Podział talii na aktywne i nieużywane teraz: przycisk „Odłóż” chowa talię do zwiniętej sekcji „Nieużywane teraz” (karty i postępy zostają, stan synchronizuje się przez Gist), „Przywróć” wraca ją na górę
- Powtórki z algorytmem FSRS (biblioteka `ts-fsrs`), podgląd terminu przy każdej ocenie
- **Tryb przed kolokwium:** w talii ustawiasz datę egzaminu, a aplikacja rozkłada nowe karty równo na dni, które zostały (ostatni dzień zostaje na powtórki), i pilnuje, żeby żadna powtórka nie wypadła po egzaminie: takie karty wracają w ostatnich 3 dniach przed nim. Po wykonaniu dziennego planu można dobrać więcej nowych kart. Bez daty wszystko działa jak dawniej.
- **Wzory LaTeX i obrazki na kartach** (KaTeX), opis formatu niżej
- **Statystyki** (📊 w nagłówku): seria dni nauki, najdłuższa seria, trafność z 30 dni, wykres powtórek dziennie i lista najtrudniejszych kart
- **Ciemny motyw:** domyślnie jak w systemie, przycisk w nagłówku przełącza Auto / Jasny / Ciemny (ustawienie osobne na każdym urządzeniu)
- **Skróty klawiszowe:** spacja lub Enter pokazuje odpowiedź, 1-4 to oceny, Esc wychodzi z powtórki, R zaczyna powtórkę talii, N to nowa karta, Ctrl+Enter dodaje kartę, S statystyki, H lista talii, D motyw, ? lista skrótów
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
W aplikacji kliknij „Sync”, utwórz token GitHub z samym uprawnieniem `gist` i wklej go na każdym urządzeniu. Dane trafiają do jednego sekretnego Gista (`fiszki-sync.json`): talie (z datą kolokwium i stanem „odłożona”), karty i historia ocen, z której liczą się statystyki. Przy konflikcie wygrywa nowsza zmiana danej karty lub talii. Token jest przechowywany tylko lokalnie w przeglądarce.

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
### Format kart: wzory i obrazki
Działa tak samo w CSV, w imporcie i w formularzu „Nowa karta” (formularz pokazuje podgląd).

| Zapis | Wynik |
|---|---|
| `$U = R \cdot I$` albo `\(U = R \cdot I\)` | wzór w linii tekstu |
| `$$R = \rho \frac{l}{S}$$` albo `\[ … \]` | wzór wyśrodkowany, w osobnej linii |
| `![schemat dzielnika](obrazki/dzielnik.png)` | obrazek, np. schemat obwodu |
| `\$` | zwykły znak dolara |

- Wzory to LaTeX w wersji obsługiwanej przez [KaTeX](https://katex.org/docs/supported.html) (ułamki, indeksy, greckie litery, `\Omega`, `\sqrt{}`, `\sum` itd.).
- Kwota typu `5 $` zostaje tekstem: po otwierającym `$` i przed zamykającym nie może być spacji.
- **Przecinek w CSV:** jeśli pole ze wzorem zawiera przecinek albo średnik (separator), weź całe pole w cudzysłów, a cudzysłów wewnątrz zapisz podwójnie (`""`). Przykład:
  ```
  Rezystancja przewodu,"$$R = \rho \frac{l}{S}$$, gdzie $\rho$ to rezystywność"
  ```
- **Obrazki w talii na gałęzi `talie`:** wrzuć plik obok CSV (np. `obrazki/dzielnik.png`) i podaj ścieżkę względną; aplikacja zamienia ją na pełny adres przy dodawaniu talii. Najlepiej PNG lub JPG, szerokość do ok. 800 px. Obrazek pobrany raz jest potem widoczny offline.
- Obrazki w kartach dodawanych ręcznie podaje się jako pełny adres `https://…` (zdjęcia nie są wgrywane do aplikacji, żeby Gist synchronizacji pozostał mały).

Zasady: `id` musi być unikalne i stałe (po nim aplikacja rozpoznaje dodaną talię). Karty są numerowane
według kolejności wierszy, więc poprawiając talię dopisuj nowe karty na końcu pliku.

## Struktura
- `src/db.ts` model danych i baza (Dexie/IndexedDB)
- `src/srs.ts` harmonogram powtórek FSRS
- `src/exam.ts` tryb przed kolokwium (dzienna porcja nowych kart, termin przed egzaminem)
- `src/rich.ts` treść kart: wzory KaTeX i obrazki
- `src/stats.ts` statystyki i wykres
- `src/theme.ts` motyw jasny/ciemny
- `src/csv.ts` parser importu
- `src/sync.ts` synchronizacja przez Gist i kopia zapasowa
- `src/main.ts` widoki: lista talii, talia, powtórka
- `public/` manifest, ikony, service worker

## Plan dalej
1. Import z Anki (.apkg)
2. Generowanie kart przez AI z notatek i PDF-ów z wykładów
3. Przypomnienia push
4. Tryb zadań z wynikiem liczbowym
