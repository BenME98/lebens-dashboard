# iOS-Widget (Claude-App)

Home- und Sperrbildschirm-Widget für iPhone und iPad mit den wichtigsten Kennzahlen des großen Dashboards.
Es läuft in der Claude-App (iOS 26.4 oder neuer) und ist dort als Artefakt „Lebens-Dashboard“ gespeichert.
Die Dateien hier sind eine Kopie zum Nachvollziehen; geändert wird das Widget über Claude.

## Datenfluss

```
Apps Script (Abschnitt Widget in Code.gs, stündlich)  →  Google-Dokument "Lebens-Dashboard Widget" (eine Zeile JSON, Dashboard-Ordner)
                                     →  Widget liest es über den Google-Drive-Connector (search_files, read_file_content)
```

Kein öffentlicher Endpunkt, kein Passwort im Widget. Das Dokument liegt privat in deinem Drive.

## Inhalt je Größe

- **Klein:** Vermögen, Balken zum 100k-Ziel, dringende Hinweise oder Training der Woche
- **Mittel:** dazu Überschuss des Monats, Training, Hinweise
- **Groß:** dazu Verlauf der letzten 12 Monate, Budget ausgegeben
- **Extra groß / iPad:** dazu geplanter Überschuss, Sparquote, Dividenden des Jahres, Trainingsserie
- **Sperrbildschirm:** Vermögen als Ring, Zeile oder Text

## Format (`v: 1`)

`stand`, `monat`, `vermoegen {gesamt, monat, ziel, zielMonat, reihe[]}`, `cashflow {ueberschussPlan, ueberschussIst, sparquote, budget, ausgegeben, buchungen}`,
`depot {dividendenJahr, positionen}`, `training {naechste, wochentag, heute, woche, ziel, serie}`, `hinweise {anzahl, dringend, top[]}`.
Neue Felder nur ergänzen, nie umbenennen. Texte enthalten keine Anführungszeichen oder Backslashes, weil der Connector das Dokument als Markdown liefert.
