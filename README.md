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

Wichtig: Alle Dateien aus `apps-script/` übernehmen: Skripte `Code.gs`, `Config.gs`, `Hinweise.gs`, `Sport.gs`, `TradeRepublic.gs`, `Depot.gs`, `Einkauf.gs`, `Immobilien.gs`, `Ziele.gs`, `Halbmarathon.gs`, `Widget.gs`, `Monatsabschluss.gs`, `Vorsorge.gs`, HTML-Dateien `Index`, `Theme`, `Modules`, `Immobilien`, `Ziele`, `Halbmarathon`, `Monatsabschluss` und `Vorsorge`, dazu `appsscript.json`.
Das Skript öffnet die Datenbasis immer per ID, es ist also egal, an welche Tabelle das Apps-Script-Projekt gebunden ist.

Nach Änderungen: *Bereitstellungen verwalten → Bearbeiten → Neue Version*, die URL bleibt gleich.

### Automatische Bereitstellung

Jeder Push auf `main` mit Änderungen in `apps-script/` wird per GitHub Action (`.github/workflows/deploy-apps-script.yml`)
mit clasp hochgeladen und die bestehende Web-App-Bereitstellung aktualisiert. Die URL bleibt gleich.
Benötigte Repo-Secrets: `CLASPRC_JSON`, `SCRIPT_ID`, `DEPLOYMENT_ID` (Einrichtung: `docs/automatische-bereitstellung.md`).

## Drive-Struktur (spiegelt das spätere NAS-Verzeichnis)

```
Dashboard/
  daten/                 Lebensdashboard-DB (später SQLite/Postgres)
  importe/traderepublic/ Trade-Republic-Exporte (+ verarbeitet/)
  importe/n26/           N26-Exporte (Import folgt)
  dokumente/             Verträge, Policen, Belege
  archiv/                Alte Stände
  backups/               Wöchentliche Datenbank-Kopien
```

Alle IDs stehen ausschließlich in `apps-script/Config.gs`.

## Module und Blueprints

Alle Bereiche sind in `apps-script/Modules.html` registriert (Gruppe, Titel, Icon, Status, geplante Funktionen).
Status `live` und `teil` haben eigene Ansichten, `blueprint` zeigt automatisch eine Seite mit den geplanten Funktionen.
Ein Modul wird gebaut, indem es eine eigene View bekommt und sein Status auf `live` wechselt.

## Hinweise (Glocke)

`apps-script/Hinweise.gs` enthält das Regelwerk. Jede Regel liefert Hinweise mit Stufe (info, warnung, dringend), Bereich und Link.
Neue Module ergänzen einfach eine Regel. Push aufs Handy (Telegram, ntfy oder E-Mail) ist in den Einstellungen vorbereitet.

## iOS-Widget

`apps-script/Widget.gs` schreibt stündlich die wichtigsten Kennzahlen als JSON in das Google-Dokument **Lebens-Dashboard Widget** im Dashboard-Ordner.
Das iPhone-Widget in der Claude-App liest nur dieses Dokument über den Google-Drive-Connector. Details: `ios-widget/README.md`.
Der Trigger wird beim ersten App-Start nach dem Update automatisch angelegt (oder per `setupTrigger`).

## Monatsabschluss

`apps-script/Monatsabschluss.gs` und `Monatsabschluss.html`. Ab 3 Tagen vor Monatsende erscheint der Abschluss in der Glocke
(am letzten Tag als Warnung, im Folgemonat bis zum 10. als dringend). Start auch jederzeit über die Karte auf Dashboard und Haushalt & Cashflow.
Der Fragebogen hat sechs Schritte: Konten und Depotwert, Einnahmen, vergessene Ausgaben, Fixkosten, weitere Bereiche
(Sparplan, Trade-Republic-Export, Miete je Immobilie, Körpergewicht, Arzttermine, Belege) und Abschluss mit Rückblick.
Beim Abschließen werden Vermögensstand, Buchungen, geänderte Vertragsbeträge und Körpergewicht übernommen.
Ein Kontostands-Abgleich (liquide Mittel gegen Vormonat plus Investiertes) schätzt, wie viel an Ausgaben nicht erfasst wurde.

## Trade-Republic-Import

Trade Republic bietet keine offizielle API. Der Import läuft deshalb halbautomatisch:

1. In der Trade-Republic-App den Transaktionsexport (CSV) erzeugen.
2. Die Datei in den Drive-Ordner **Dashboard / importe / traderepublic** legen (geht auch vom Handy über die Drive-App „Teilen → Drive“).
3. Der Import läuft täglich um 6 Uhr automatisch, oder sofort über **Jetzt importieren** im Dashboard.

Einmalig im Apps-Script-Editor die Funktion `setupTrigger` auswählen und ausführen. Sie legt drei Trigger an: Import (täglich 6 Uhr), Hinweise (täglich 7 Uhr), Datenbank-Backup (sonntags 3 Uhr, die letzten 8 bleiben).
Doppelte Transaktionen werden über `transaction_id` erkannt, ein vollständiger Export kann also jedes Mal einfach erneut abgelegt werden.
Verarbeitete Dateien landen im Unterordner `verarbeitet`.

## Inhalt

| Pfad | Zweck |
|---|---|
| `apps-script/` | Web-App: Backend (`Code.gs`, `Config.gs`, `Hinweise.gs`, `Sport.gs`, `TradeRepublic.gs`, `Depot.gs`, `Einkauf.gs`, `Immobilien.gs`), Frontend (`Index.html`, `Modules.html`, `Immobilien.html`), Manifest |
| `docs/datenschema.md` | Tabellen und Spalten der Datenbasis |
| `tools/import_finanzen.py` | Einmaliger Import aus der alten Tabelle „Finanzen“ |
