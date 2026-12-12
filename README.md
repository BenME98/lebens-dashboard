# Lebens-Dashboard

Persönliches Dashboard für alle Lebensbereiche (Finanzen, Versicherungen, Bauen, Sport, Reisen …).
Start: **Finanzen** – eine klügere Einnahmen-Ausgaben-Übersicht mit Soll gegen Ist.

## Architektur

```
Frontend (apps-script/Index.html)   ← spricht nur über das api-Objekt
        │
Backend  (apps-script/Code.gs)      ← api_financeDashboard, api_addBuchung, api_deleteBuchung
        │
Daten    (Google-Tabelle "Lebensdashboard-DB")
```

Phase 1 läuft komplett in Google Drive (Sheets + Apps Script als Web-App, für Laptop und Smartphone).
Phase 2 zieht auf einen eigenen NAS: die Blätter werden SQLite/Postgres-Tabellen, die `api_*`-Funktionen
werden REST-Endpunkte, im Frontend wird nur der API-Adapter auf `fetch()` umgestellt.
Neue Lebensbereiche kommen als eigene Tabellen, eigene `api_*`-Funktionen und eigene Frontend-Module dazu.

## Einrichten

1. Tabelle **Lebensdashboard-DB** öffnen → **Erweiterungen → Apps Script**.
2. `Code.gs` durch `apps-script/Code.gs` ersetzen, eine HTML-Datei `Index` mit dem Inhalt von
   `apps-script/Index.html` anlegen, in den Projekteinstellungen „appsscript.json anzeigen“ aktivieren
   und durch `apps-script/appsscript.json` ersetzen.
3. **Bereitstellen → Neue Bereitstellung → Web-App** (Ausführen als: Ich, Zugriff: Nur ich).
4. URL als Lesezeichen speichern, am Smartphone „Zum Home-Bildschirm hinzufügen“.

Wichtig: Alle vier Dateien aus `apps-script/` übernehmen (`Code.gs`, `TradeRepublic.gs`, `Index.html`, `appsscript.json`).
Das Skript öffnet die Datenbasis immer per ID, es ist also egal, an welche Tabelle das Apps-Script-Projekt gebunden ist.

Nach Änderungen: *Bereitstellungen verwalten → Bearbeiten → Neue Version*, die URL bleibt gleich.

Optional mit [clasp](https://github.com/google/clasp): `clasp clone <scriptId> --rootDir apps-script`, danach `clasp push`.

## Trade-Republic-Import

Trade Republic bietet keine offizielle API. Der Import läuft deshalb halbautomatisch:

1. In der Trade-Republic-App den Transaktionsexport (CSV) erzeugen.
2. Die Datei in den Drive-Ordner **Lebensdashboard Import / Trade Republic** legen (geht auch vom Handy über die Drive-App „Teilen → Drive“).
3. Der Import läuft täglich um 6 Uhr automatisch, oder sofort über **Jetzt importieren** im Dashboard.

Einmalig im Apps-Script-Editor die Funktion `setupTrigger` auswählen und ausführen, damit der tägliche Import angelegt wird.
Doppelte Transaktionen werden über `transaction_id` erkannt, ein vollständiger Export kann also jedes Mal einfach erneut abgelegt werden.
Verarbeitete Dateien landen im Unterordner `verarbeitet`.

## Inhalt

| Pfad | Zweck |
|---|---|
| `apps-script/` | Web-App: Backend (`Code.gs`, `TradeRepublic.gs`), Frontend (`Index.html`), Manifest |
| `docs/datenschema.md` | Tabellen und Spalten der Datenbasis |
| `tools/import_finanzen.py` | Einmaliger Import aus der alten Tabelle „Finanzen“ |
