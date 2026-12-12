# Automatische Bereitstellung einrichten (einmalig, ca. 10 Minuten)

## 1. Apps Script API einschalten
https://script.google.com/home/usersettings → „Google Apps Script API“ auf **An**.

## 2. Google-Zugang für clasp erzeugen (am Laptop, Terminal)
Voraussetzung: Node.js (https://nodejs.org, LTS).

```
npx @google/clasp@2.4.2 login
```

Im Browser mit dem Google-Konto anmelden, dem der Drive-Ordner „Dashboard“ gehört, und zustimmen.
Danach liegt die Datei `~/.clasprc.json` in deinem Benutzerordner. Inhalt anzeigen:

- macOS/Linux: `cat ~/.clasprc.json`
- Windows: `type %USERPROFILE%\.clasprc.json`

## 3. IDs aus dem Apps-Script-Projekt
- **Script-ID:** Apps-Script-Editor → Zahnrad (Projekteinstellungen) → „Script-ID“.
- **Deployment-ID:** Bereitstellen → Bereitstellungen verwalten → die Web-App auswählen → „Bereitstellungs-ID“.

## 4. Secrets im Repo anlegen
GitHub → Repo `lebens-dashboard` → Settings → Secrets and variables → Actions → **New repository secret**:

| Name | Wert |
|---|---|
| `CLASPRC_JSON` | kompletter Inhalt von `~/.clasprc.json` |
| `SCRIPT_ID` | Script-ID |
| `DEPLOYMENT_ID` | Deployment-ID |

## 5. Testen
GitHub → Actions → „Apps Script bereitstellen“ → **Run workflow**. Ein grüner Haken heißt: Web-App ist aktuell.

Hinweis: Der Upload ersetzt alle Dateien im Apps-Script-Projekt durch den Stand aus `apps-script/`.
Änderungen direkt im Online-Editor gehen beim nächsten Upload verloren, also künftig nur noch über das Repo ändern.
Der Zugang in `CLASPRC_JSON` erlaubt Zugriff auf deine Apps-Script-Projekte. Bei Verdacht auf Missbrauch unter
https://myaccount.google.com/permissions den Zugriff für „clasp“ entfernen und neu anmelden.
