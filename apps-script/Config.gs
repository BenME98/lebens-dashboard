/**
 * Zentrale Konfiguration. Alle IDs der Google-Drive-Welt stehen NUR hier.
 *
 * Ordnerstruktur in Drive (spiegelt die spätere NAS-Struktur):
 *   Dashboard/
 *     daten/        Datenbank (heute: Tabelle Lebensdashboard-DB, später: SQLite/Postgres)
 *     importe/      Eingang für Exporte, je Quelle ein Unterordner (traderepublic, n26, …)
 *       <quelle>/verarbeitet/
 *     dokumente/    Verträge, Policen, Belege, je Bereich ein Unterordner
 *     archiv/       Alte Stände, abgeschlossene Vorgänge
 *     backups/      Regelmäßige Sicherungen der Datenbank
 *
 * Beim NAS-Umzug wird aus jeder ID ein Pfad, z. B. folders.importe_traderepublic
 * → /volume1/dashboard/importe/traderepublic.
 */
var CONFIG = {
  version: 2,
  db: '1FkPBjQJoF7Yqtwoph4kldlglQ_H0ReAyewAH7Fso8_U',
  folders: {
    root: '1gXKbbM8Cf2cPk5BtRSE4wwhZCa0ZlS6n',
    daten: '1jV8siWXrBEjcHXCFSotZrojac_o_sE2s',
    importe: '1rnhTauNRZecbBlEmdDtnJ1glCdZx7eX_',
    importe_traderepublic: '1hWV4M7r8ZF1sbQPl8FrQlFqkX9LS2fRt',
    importe_n26: '1FEyTnhHQkIsRa16ZT_-dOjWlgxNqKVyK',
    dokumente: '1Lbzqc4Wfhs01riAYhB1vEtNTHGuoyWTR',
    archiv: '1h6FuWf-DYoI6NB641HAXMyijajpUoIOs',
    backups: '1lELdsks9XXXt90VDiRUhDGVY43_bWAx7'
  },
  zeitzone: 'Europe/Berlin'
};

/* ---------- Einstellungen (vom Nutzer pflegbar, Blatt "einstellungen") ---------- */

var EINSTELLUNGEN_DEFAULT = {
  name: 'Ben',
  kinder: '',                         // kommagetrennt, z. B. "Mia, Paul"
  benachrichtigung_kanal: 'keiner',   // keiner | telegram | ntfy | email
  benachrichtigung_ziel: '',          // Chat-ID, ntfy-Topic oder E-Mail
  import_warnung_tage: 90,
  vermoegen_snapshot_tage: 45,
  budget_warnung_prozent: 90,
  theme: 'dunkel',                    // dunkel | hell
  steigerung_intervall_wochen: 3,
  steigerung_vorlauf_tage: 3,
  koerpergewicht_kg: '',
  groesse_cm: 200,
  alter: 28,
  ernaehrung: 'vegan',
  anzeigename: 'Ben Erlenhof',
  dividenden_hinweise: 'beide',     // aus | ex | zahlung | beide
  dividenden_vorlauf_tage: 3,
  einkauf_rhythmus_tage: 7
};

function einstellungen_() {
  var s = JSON.parse(JSON.stringify(EINSTELLUNGEN_DEFAULT));
  if (hasTable_('einstellungen')) {
    readTable_('einstellungen').forEach(function (r) { if (r.schluessel) s[r.schluessel] = r.wert; });
  }
  return s;
}

function api_einstellungen() {
  return { werte: einstellungen_(), ordner: CONFIG.folders, db: CONFIG.db, version: CONFIG.version };
}

/** Speichert erlaubte Einstellungen. */
function api_saveEinstellungen(werte) {
  var sh = ensureSheet_('einstellungen', ['schluessel', 'wert']);
  Object.keys(werte || {}).forEach(function (k) {
    if (!(k in EINSTELLUNGEN_DEFAULT)) return;
    var v = String(werte[k]).slice(0, 300);
    var keys = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues(), found = false;
    for (var i = 1; i < keys.length; i++) if (keys[i][0] === k) { sh.getRange(i + 1, 2).setValue(v); found = true; break; }
    if (!found) sh.appendRow([k, v]);
  });
  return api_einstellungen();
}

/** Einmalig ausführen: richtet alle Trigger ein (Import, Hinweise, Backup). */
function setupTrigger() {
  var wanted = { importTradeRepublic: 6, aktualisiereDividendenTermine: 5, sammleHinweise: 7, backupDatenbank: 3 };
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (wanted[t.getHandlerFunction()] !== undefined) ScriptApp.deleteTrigger(t);
  });
  Object.keys(wanted).forEach(function (fn) {
    var b = ScriptApp.newTrigger(fn).timeBased();
    (fn === 'backupDatenbank' ? b.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.SUNDAY) : b.everyDays(1)).atHour(wanted[fn]).create();
  });
  if (typeof setupWidgetTrigger === 'function') setupWidgetTrigger();
}

/** Wöchentliche Kopie der Datenbank nach backups/, die letzten 8 bleiben. */
function backupDatenbank() {
  var folder = DriveApp.getFolderById(CONFIG.folders.backups);
  var stamp = Utilities.formatDate(new Date(), CONFIG.zeitzone, 'yyyy-MM-dd');
  DriveApp.getFileById(CONFIG.db).makeCopy('Lebensdashboard-DB backup ' + stamp, folder);
  var files = [], it = folder.getFiles();
  while (it.hasNext()) files.push(it.next());
  files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(8).forEach(function (f) { f.setTrashed(true); });
}
