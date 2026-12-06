# Talie publikowane na żywo

Ta gałąź zawiera tylko talie. Aplikacja czyta `index.json` stąd przy każdym otwarciu listy talii
(przez raw.githubusercontent.com), więc nowa talia pojawia się w sekcji „Gotowe talie” od razu po
wypchnięciu, bez merge'a i bez wdrożenia.

Dodanie talii: wrzuć plik CSV (dwie kolumny: przód, tył) i dopisz wpis do `index.json`:
`{ "id": "unikalny-id", "name": "Nazwa talii", "file": "plik.csv" }`. Nie zmieniaj `id` istniejących talii.
