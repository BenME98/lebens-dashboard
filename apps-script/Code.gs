/**
 * Lebens-Dashboard – komplettes Backend in einer Datei.
 * Im Apps-Script-Editor gibt es nur noch zwei Dateien: Code.gs (diese) und Index.html.
 */


/**********************************************************************/
/* Abschnitt: Config                                                  */
/**********************************************************************/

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
  einkauf_rhythmus_tage: 7,
  freistellung_gesamt: 1000,         // Sparerpauschbetrag: 1.000 € ledig, 2.000 € zusammen veranlagt
  freistellung_tr: 1000,             // davon bei Trade Republic erteilt (Rest z. B. bei N26 fürs Tagesgeld)
  hausrat_versicherungssumme: '',
  hausrat_wohnflaeche: ''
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
  werte = werte || {};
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


/**********************************************************************/
/* Abschnitt: Code                                                    */
/**********************************************************************/

/**
 * Lebens-Dashboard – Backend (Google Apps Script)
 *
 * Datenbasis: Tabelle "Lebensdashboard-DB". Jedes Blatt ist eine Tabelle,
 * Zeile 1 enthält die Spaltennamen. Das Frontend spricht nur über die
 * öffentlichen API-Funktionen unten (api_*) mit dem Backend. Beim späteren
 * Umzug auf den NAS werden genau diese Funktionen als REST-Endpunkte
 * nachgebaut, das Frontend tauscht nur seinen API-Adapter.
 */

// Die Datenbasis wird immer per ID geöffnet (CONFIG.db im Abschnitt Konfiguration oben).

/** Alles für den Start der App in einem Aufruf. */
function api_bootstrap() {
  var sport = null;
  try { sport = api_sport(); } catch (e) { console.warn('Sport: ' + e); }
  var ziele = null;
  try { ziele = api_ziele(); } catch (e) { console.warn('Ziele: ' + e); }
  try { widgetEinrichten_(); } catch (e) { console.warn('Widget: ' + e); }
  try { trVermoegenNachtragen_(); } catch (e) { console.warn('TR-Vermögensübersichten: ' + e); }
  return { finanzen: api_financeDashboard(), hinweise: hinweise_(), einstellungen: api_einstellungen(), sport: sport, ziele: ziele };
}

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Lebens-Dashboard')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/* ------------------------------------------------------------------ */
/* Datenzugriff (Repository-Schicht)                                   */
/* ------------------------------------------------------------------ */

var db__ = null;
function db_() {
  return db__ || (db__ = SpreadsheetApp.openById(CONFIG.db));
}

function hasTable_(name) {
  return !!db_().getSheetByName(name);
}

function readTable_(name) {
  var sh = db_().getSheetByName(name);
  if (!sh) throw new Error('Blatt fehlt: ' + name);
  var values = sh.getDataRange().getValues();
  var header = values.shift();
  return values
    .filter(function (r) { return r.join('') !== ''; })
    .map(function (r) {
      var o = {};
      header.forEach(function (h, i) { o[h] = r[i] instanceof Date ? fmtDate_(r[i]) : r[i]; });
      return o;
    });
}

function appendRow_(name, obj) {
  var sh = db_().getSheetByName(name);
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  sh.appendRow(header.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; }));
}

function deleteById_(name, id) {
  var sh = db_().getSheetByName(name);
  var ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (var i = ids.length - 1; i >= 1; i--) {
    if (String(ids[i][0]) === String(id)) { sh.deleteRow(i + 1); return true; }
  }
  return false;
}

function fmtDate_(d) {
  return Utilities.formatDate(d, 'Europe/Berlin', 'yyyy-MM-dd');
}

function num_(v) {
  var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

/* ------------------------------------------------------------------ */
/* Öffentliche API                                                     */
/* ------------------------------------------------------------------ */

/** Alles, was die Finanzseite für einen Monat (yyyy-MM) braucht. */
function api_financeDashboard(monat) {
  monat = monat || Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM');

  var vertraege = readTable_('vertraege');
  var aktiveV = vertraege.filter(function (v) { return v.aktiv === true || v.aktiv === 'TRUE'; });
  var fix = sum_(aktiveV, 'betrag_monatlich');

  var gruppen = {};
  aktiveV.forEach(function (v) {
    (gruppen[v.gruppe] = gruppen[v.gruppe] || { name: v.gruppe, summe: 0, vertraege: [] });
    gruppen[v.gruppe].summe += num_(v.betrag_monatlich);
    gruppen[v.gruppe].vertraege.push({ id: v.id, name: v.name, monatlich: num_(v.betrag_monatlich), intervall: v.intervall || 'monatlich', ende: v.ende || '', kuendigungsfrist: v.kuendigungsfrist || '', anbieter: v.anbieter || '', notiz: v.notiz || '' });
  });
  var luecken = vertraege
    .filter(function (v) { return !(v.aktiv === true || v.aktiv === 'TRUE'); })
    .map(function (v) { return { id: v.id, name: v.name, gruppe: v.gruppe, notiz: v.notiz }; });

  var einnahmenPlan = readTable_('einnahmen_plan');
  var einnahmenSoll = sum_(einnahmenPlan.filter(function (e) { return e.name.indexOf('Ø') !== 0; }), 'betrag_monatlich');
  var budgets = readTable_('budgets');
  var variabelSoll = sum_(budgets, 'betrag_monatlich');
  var ausgabenSoll = fix + variabelSoll;

  var buchungen = readTable_('buchungen').filter(function (b) { return String(b.datum).slice(0, 7) === monat; });
  var istAusgaben = 0, istEinnahmenExtra = 0, proKat = {};
  buchungen.forEach(function (b) {
    var v = num_(b.betrag);
    if (b.typ === 'Einnahme') istEinnahmenExtra += v;
    else { istAusgaben += v; proKat[b.kategorie] = (proKat[b.kategorie] || 0) + v; }
  });

  // Budget-System: Die Unterkonten (z. B. Ernährung, Spaß) werden jeden Monat voll befüllt und gelten als ausgegeben.
  // Reicht ein Unterkonto nicht, kommt der Rest aus dem N26-Notgroschen. Das ergibt der Monatsabschluss
  // und wird dort als Ausgabe "über Budget" gebucht. Einzelne Buchungen gibt es nicht mehr.
  var budgetStatus = readTable_('kategorien')
    .filter(function (k) { return k.typ === 'Ausgabe'; })
    .map(function (k) {
      var b = budgets.filter(function (x) { return x.kategorie === k.name; })[0];
      var soll = b ? num_(b.betrag_monatlich) : 0;
      return { kategorie: k.name, soll: soll, ist: soll + (proKat[k.name] || 0), ueber: proKat[k.name] || 0 };
    })
    .filter(function (x) { return x.soll > 0 || x.ist > 0; });

  var tageImMonat = new Date(+monat.slice(0, 4), +monat.slice(5, 7), 0).getDate();
  var ueberschussSoll = einnahmenSoll - ausgabenSoll;

  return {
    monat: monat,
    plan: {
      einnahmen: einnahmenPlan.map(function (e) { return { name: e.name, betrag: num_(e.betrag_monatlich) }; }),
      einnahmenSumme: einnahmenSoll,
      fixkosten: fix,
      budgets: budgets.map(function (b) { return { kategorie: b.kategorie, betrag: num_(b.betrag_monatlich) }; }),
      ausgabenSumme: ausgabenSoll,
      ueberschuss: ueberschussSoll,
      sparquote: einnahmenSoll ? ueberschussSoll / einnahmenSoll : 0,
      proTag: ueberschussSoll / tageImMonat
    },
    ist: {
      anzahl: buchungen.length,
      variabel: variabelSoll + istAusgaben,
      ueberBudget: istAusgaben,
      einnahmenExtra: istEinnahmenExtra,
      ueberschuss: einnahmenSoll + istEinnahmenExtra - fix - variabelSoll - istAusgaben
    },
    budgetTreue: budgetTreue_(),
    budgetStatus: budgetStatus,
    buchungen: buchungen.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }),
    kategorien: readTable_('kategorien'),
    vertraege: { gruppen: Object.keys(gruppen).map(function (k) { return gruppen[k]; }), luecken: luecken, summe: fix },
    vermoegen: vermoegen_(),
    dividenden: dividenden_(),
    depot: depotSummary_()
  };
}

/** Vertrag anlegen/ändern: {id?, name, gruppe, betrag_monatlich, intervall, ende, kuendigungsfrist, anbieter, notiz} */
function api_vertragSave(v) {
  var name = String(v.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Name fehlt.');
  var intervall = ['monatlich', 'vierteljährlich', 'halbjährlich', 'jährlich'].indexOf(v.intervall) >= 0 ? v.intervall : 'monatlich';
  var faktor = { 'monatlich': 1, 'vierteljährlich': 3, 'halbjährlich': 6, 'jährlich': 12 }[intervall];
  var patch = { name: name, gruppe: String(v.gruppe || 'Abos & Mitgliedschaften').slice(0, 60),
    betrag_monatlich: Math.round(num_(v.betrag) / faktor * 100) / 100, intervall: intervall,
    ende: /^\d{4}-\d{2}-\d{2}$/.test(v.ende || '') ? v.ende : '', kuendigungsfrist: v.kuendigungsfrist ? num_(v.kuendigungsfrist) : '',
    anbieter: String(v.anbieter || '').slice(0, 80), aktiv: true, notiz: String(v.notiz || '').slice(0, 200) };
  if (!v.id || !updateById_('vertraege', v.id, patch)) {
    patch.id = 'v' + Utilities.getUuid().slice(0, 8);
    appendRow_('vertraege', patch);
  }
  return api_financeDashboard();
}

function api_vertragDelete(id) {
  deleteById_('vertraege', id);
  return api_financeDashboard();
}

/* ------------------------------------------------------------------ */
/* Auswertungen                                                        */
/* ------------------------------------------------------------------ */

function vermoegen_() {
  var rows = readTable_('vermoegen_snapshots').map(function (r) {
    return { monat: String(r.monat).slice(0, 7), gesamt: num_(r.gesamt) };
  });
  var n = rows.length, prognose = null;
  if (n >= 13) {
    var rate = (rows[n - 1].gesamt - rows[n - 13].gesamt) / 12;
    if (rate > 0) {
      var ziel = 100000, rest = ziel - rows[n - 1].gesamt;
      var monate = Math.ceil(rest / rate);
      var y = +rows[n - 1].monat.slice(0, 4), m = +rows[n - 1].monat.slice(5, 7) - 1 + monate;
      prognose = { ziel: ziel, rateProMonat: rate, monat: (y + Math.floor(m / 12)) + '-' + ('0' + (m % 12 + 1)).slice(-2) };
    }
  }
  return { reihe: rows, prognose: prognose };
}

/**
 * Budget-Treue aus den Monatsabschlüssen: War der Monat im Budget oder musste der N26-Notgroschen aushelfen?
 * Dazu der aktuelle Notgroschen (N26-Tagesgeld + Trade-Republic-Guthaben) und wie viele Monatsausgaben er deckt.
 */
function budgetTreue_() {
  var e = maEintraege_();
  var monate = Object.keys(e).sort().filter(function (m) { return e[m].status === 'abgeschlossen'; }).map(function (m) {
    var x = e[m], b = (x.daten || {}).budget || null, k = (x.daten || {}).konten || {};
    return { monat: m, label: maLabel_(m), erfasst: !!(b && b.erfasst), ueberzug: b ? num_(b.ueberzug) : 0, imBudget: b ? !!b.imBudget : null,
      sonder: b ? num_(b.sonder) : 0, sonderNotiz: b ? String(b.sonderNotiz || '') : '', aufteilung: b ? b.aufteilung || {} : {},
      n26: k.tagesgeld === '' || k.tagesgeld === undefined ? null : num_(k.tagesgeld), tr: k.tr_cash === '' || k.tr_cash === undefined ? null : num_(k.tr_cash),
      ausgaben: x.ausgaben };
  });
  var mitBudget = monate.filter(function (x) { return x.erfasst; });
  var serie = 0;
  for (var i = mitBudget.length - 1; i >= 0 && mitBudget[i].imBudget; i--) serie++;
  var proKat = {};
  mitBudget.forEach(function (x) { Object.keys(x.aufteilung).forEach(function (k) { proKat[k] = round2_((proKat[k] || 0) + num_(x.aufteilung[k])); }); });
  var letzter = monate.filter(function (x) { return x.n26 !== null || x.tr !== null; }).pop() || null;
  return {
    monate: mitBudget.slice(-12),
    imBudget: mitBudget.filter(function (x) { return x.imBudget; }).length,
    gesamt: mitBudget.length,
    serie: serie,
    summeUeberzug: round2_(mitBudget.reduce(function (s, x) { return s + x.ueberzug; }, 0)),
    proKategorie: proKat,
    notgroschen: letzter ? { monat: letzter.monat, label: letzter.label, n26: letzter.n26 || 0, tr: letzter.tr || 0, summe: round2_((letzter.n26 || 0) + (letzter.tr || 0)) } : null
  };
}

function dividenden_() {
  var proJahr = {};
  if (hasTable_('depot_dividenden')) {
    readTable_('depot_dividenden').forEach(function (r) {
      var y = String(r.datum).slice(0, 4);
      proJahr[y] = (proJahr[y] || 0) + num_(r.netto);
    });
  } else readTable_('dividenden_monat').forEach(function (r) {
    var y = String(r.monat).slice(0, 4);
    proJahr[y] = (proJahr[y] || 0) + num_(r.betrag_netto);
  });
  return Object.keys(proJahr).sort().map(function (y) { return { jahr: y, betrag: Math.round(proJahr[y] * 100) / 100 }; });
}

function sum_(arr, key) {
  return arr.reduce(function (s, x) { return s + num_(x[key]); }, 0);
}


/**********************************************************************/
/* Abschnitt: Hinweise                                                */
/**********************************************************************/

/**
 * Hinweise (Benachrichtigungen) als Regelwerk.
 *
 * Jede Regel ist eine Funktion, die eine Liste von Hinweisen liefert:
 *   { id, bereich, titel, text, stufe: 'info'|'warnung'|'dringend', faellig: 'yyyy-MM-dd'|null, link: '#route' }
 * Neue Module registrieren einfach eine weitere Regel in HINWEIS_REGELN.
 * sammleHinweise() läuft täglich (Trigger) und schickt neue dringende Hinweise
 * später an den Push-Kanal aus den Einstellungen (Telegram/ntfy/E-Mail, Blueprint).
 */

var HINWEIS_REGELN = [
  function importAlter(e) {
    if (!hasTable_('meta')) return [];
    var meta = {};
    readTable_('meta').forEach(function (m) { meta[m.schluessel] = m.wert; });
    var t = meta.tr_letzter_import ? new Date(meta.tr_letzter_import) : null;
    var tage = t ? Math.floor((new Date() - t) / 864e5) : null;
    if (tage !== null && tage < num_(e.import_warnung_tage)) return [];
    return [{
      id: 'import-tr', bereich: 'Aktien & Depot', stufe: tage === null ? 'info' : 'warnung',
      titel: tage === null ? 'Noch kein Trade-Republic-Import' : 'Trade-Republic-Export ist ' + tage + ' Tage alt',
      text: 'Lege einen neuen Transaktionsexport in den Ordner importe/traderepublic.', link: '#aktien'
    }];
  },
  function versicherungsLuecken() {
    return readTable_('vertraege').filter(function (v) { return !(v.aktiv === true || v.aktiv === 'TRUE'); })
      .map(function (v) {
        return { id: 'luecke-' + v.id, bereich: v.gruppe, stufe: 'warnung', titel: v.name + ' fehlt', text: v.notiz || 'Absicherung prüfen.', link: '#versicherungen' };
      });
  },
  function kuendigungsfristen() {
    var heute = new Date(), out = [];
    readTable_('vertraege').forEach(function (v) {
      if (!v.ende || !v.kuendigungsfrist) return;
      var ende = new Date(v.ende), frist = new Date(ende);
      frist.setDate(frist.getDate() - num_(v.kuendigungsfrist));
      var tage = Math.ceil((frist - heute) / 864e5);
      if (tage >= 0 && tage <= 30) out.push({
        id: 'frist-' + v.id, bereich: v.gruppe, stufe: tage <= 7 ? 'dringend' : 'warnung',
        titel: 'Kündigungsfrist ' + v.name + ' in ' + tage + ' Tagen', text: 'Vertrag läuft bis ' + fmtDate_(ende) + '.',
        faellig: fmtDate_(frist), link: '#versicherungen'
      });
    });
    return out;
  },
  function vermoegenSnapshot(e) {
    var r = readTable_('vermoegen_snapshots');
    if (!r.length) return [];
    var last = String(r[r.length - 1].monat).slice(0, 7);
    var tage = Math.floor((new Date() - new Date(last + '-01')) / 864e5);
    if (tage < num_(e.vermoegen_snapshot_tage)) return [];
    return [{ id: 'snapshot', bereich: 'Haushalt & Cashflow', stufe: 'info', titel: 'Vermögensstand nachtragen',
      text: 'Der letzte Eintrag ist von ' + last + '.', link: '#cashflow' }];
  }
];

function hinweise_() {
  var e = einstellungen_(), out = [];
  // Regeln aus Modul-Dateien (zur Laufzeit aufgelöst, unabhängig von der Dateireihenfolge)
  var modulRegeln = [typeof sportHinweise_ === 'function' ? sportHinweise_ : null,
    typeof dividendenHinweise_ === 'function' ? dividendenHinweise_ : null,
    typeof freistellungHinweise_ === 'function' ? freistellungHinweise_ : null,
    typeof inventarHinweise_ === 'function' ? inventarHinweise_ : null,
    typeof einkaufHinweise_ === 'function' ? einkaufHinweise_ : null,
    typeof immoHinweise_ === 'function' ? immoHinweise_ : null,
    typeof hmHinweise_ === 'function' ? hmHinweise_ : null,
    typeof monatsabschlussHinweise_ === 'function' ? monatsabschlussHinweise_ : null,
    typeof vorsorgeHinweise_ === 'function' ? vorsorgeHinweise_ : null].filter(Boolean);
  HINWEIS_REGELN.concat(modulRegeln).forEach(function (regel) {
    try { out = out.concat(regel(e)); } catch (err) { console.warn('Regel ' + regel.name + ': ' + err); }
  });
  var rang = { dringend: 0, warnung: 1, info: 2 };
  return out.sort(function (a, b) { return rang[a.stufe] - rang[b.stufe]; });
}

function api_hinweise() { return hinweise_(); }

/** Täglicher Lauf: Hinweise protokollieren; Push-Versand folgt mit dem Kanal aus den Einstellungen. */
function sammleHinweise() {
  var h = hinweise_();
  setMeta_('hinweise_letzter_lauf', new Date().toISOString());
  setMeta_('hinweise_anzahl', h.length);
  try { exportWidgetKpis(); } catch (e) { console.warn('Widget-Export: ' + e); }
  // Blueprint: sendePush_(h.filter(x => x.stufe === 'dringend' && neu)), Kanal aus einstellungen_().
}


/**********************************************************************/
/* Abschnitt: Sport                                                   */
/**********************************************************************/

/**
 * Sport-Modul: Trainingsplan, Protokoll, Gewichtssteigerung, Ernährung.
 *
 * Tabellen (werden beim ersten Aufruf angelegt):
 *   training_einheiten  id, name, wochentag (1=Mo … 7=So), reihenfolge
 *   training_uebungen   id, einheit_id, name, gewicht, saetze, wdh, schritt_kg, reihenfolge, aktiv
 *   training_log        id, datum, einheit_id, uebung_id, uebung, gewicht, saetze, wdh, erstellt_am
 *   training_gewichte   id, datum, uebung, gewicht_alt, gewicht_neu   (jede Gewichtsänderung)
 *   ernaehrung_log      id, datum, protein_g, kcal, label, erstellt_am
 *
 * Übungen mit gleichem Namen (z. B. Beinpresse in zwei Einheiten) teilen sich das Gewicht.
 */

var SPORT_TABELLEN = {
  training_einheiten: ['id', 'name', 'wochentag', 'reihenfolge'],
  training_uebungen: ['id', 'einheit_id', 'name', 'gewicht', 'saetze', 'wdh', 'schritt_kg', 'reihenfolge', 'aktiv'],
  training_log: ['id', 'datum', 'einheit_id', 'uebung_id', 'uebung', 'gewicht', 'saetze', 'wdh', 'erstellt_am'],
  training_gewichte: ['id', 'datum', 'uebung', 'gewicht_alt', 'gewicht_neu'],
  ernaehrung_log: ['id', 'datum', 'protein_g', 'kcal', 'label', 'erstellt_am']
};

var SPORT_START = [
  { id: 'e1', name: 'Ganzkörper', wochentag: 1, uebungen: [['Kreuzheben', ''], ['Butterfly', 8], ['Vertikale Zugbewegung Eng', ''], ['Beinpresse', 160], ['Vertikale Druckbewegung', 30], ['Bizeps Isolation', 17.5], ['Trizeps Isolation', 25]] },
  { id: 'e2', name: 'Oberkörper', wochentag: 4, uebungen: [['Horizontale Druckbewegung', 55], ['Vertikale Zugbewegung Breit', 60], ['Schulterheben', 8], ['Horizontale Zugbewegung Breit', 70], ['Bizeps Isolation', 17.5], ['Trizeps Isolation', 25]] },
  { id: 'e3', name: 'Unterkörper', wochentag: 6, uebungen: [['Beinpresse', 160], ['Beinbeuge', 40], ['Adduktoren', 65], ['Beinstrecker', 70], ['Abduktoren', 65], ['Waden', 60], ['Bauch', 35]] }
];

function ensureSport_() {
  Object.keys(SPORT_TABELLEN).forEach(function (t) { ensureSheet_(t, SPORT_TABELLEN[t]); });
  if (readTable_('training_einheiten').length) return;
  var heute = heute_(), n = 0;
  SPORT_START.forEach(function (e, i) {
    appendRow_('training_einheiten', { id: e.id, name: e.name, wochentag: e.wochentag, reihenfolge: i + 1 });
    e.uebungen.forEach(function (u, j) {
      n++;
      appendRow_('training_uebungen', { id: 'u' + n, einheit_id: e.id, name: u[0], gewicht: u[1], saetze: 3, wdh: "'8-12",
        schritt_kg: u[1] !== '' && u[1] < 20 ? 1 : 2.5, reihenfolge: j + 1, aktiv: true });
    });
  });
  // Startpunkt für das Steigerungsintervall: heute.
  var namen = {};
  SPORT_START.forEach(function (e) { e.uebungen.forEach(function (u) { if (u[1] !== '' && !namen[u[0]]) { namen[u[0]] = 1; appendRow_('training_gewichte', { id: Utilities.getUuid(), datum: heute, uebung: u[0], gewicht_alt: '', gewicht_neu: u[1] }); } }); });
}

function heute_() { return Utilities.formatDate(new Date(), CONFIG.zeitzone, 'yyyy-MM-dd'); }

function updateById_(name, id, patch) {
  var sh = db_().getSheetByName(name), data = sh.getDataRange().getValues(), header = data[0];
  for (var i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(id)) {
      var row = data[i].slice();
      Object.keys(patch).forEach(function (k) { var c = header.indexOf(k); if (c >= 0) row[c] = patch[k]; });
      sh.getRange(i + 1, 1, 1, row.length).setValues([row]);
      return true;
    }
  }
  return false;
}

function addTage_(datum, tage) {
  var d = new Date(datum + 'T12:00:00'); d.setDate(d.getDate() + tage);
  return Utilities.formatDate(d, CONFIG.zeitzone, 'yyyy-MM-dd');
}

function tageBis_(datum) {
  return Math.round((new Date(datum + 'T12:00:00') - new Date(heute_() + 'T12:00:00')) / 864e5);
}

/* ---------------------------------------------------------------- */
/* Auswertung                                                        */
/* ---------------------------------------------------------------- */

function sportSteigerungen_(uebungen, e) {
  var intervall = Math.max(1, num_(e.steigerung_intervall_wochen)) * 7;
  var letzte = {};
  readTable_('training_gewichte').forEach(function (g) {
    if (!letzte[g.uebung] || String(g.datum) > letzte[g.uebung]) letzte[g.uebung] = String(g.datum);
  });
  var log = readTable_('training_log'), seen = {}, out = [];
  uebungen.forEach(function (u) {
    if (seen[u.name] || u.gewicht === '' || !(u.aktiv === true || u.aktiv === 'TRUE')) return;
    seen[u.name] = true;
    var seit = letzte[u.name] || heute_();
    var faellig = addTage_(seit, intervall);
    var einheiten = log.filter(function (l) { return l.uebung === u.name && String(l.datum) >= seit; }).length;
    out.push({ uebung: u.name, gewicht: num_(u.gewicht), naechstes: num_(u.gewicht) + num_(u.schritt_kg || 2.5),
      seit: seit, faellig: faellig, tage: tageBis_(faellig), einheitenSeither: einheiten });
  });
  return out.sort(function (a, b) { return a.tage - b.tage; });
}

function ernaehrung_(e) {
  var kg = num_(e.koerpergewicht_kg), cm = num_(e.groesse_cm) || 200, alter = num_(e.alter) || 28;
  var heute = heute_(), eintraege = readTable_('ernaehrung_log').filter(function (r) { return String(r.datum) === heute; });
  var res = { profil: { kg: kg || null, cm: cm, alter: alter, ernaehrung: e.ernaehrung || 'vegan' }, heute: {
    protein: eintraege.reduce(function (s, r) { return s + num_(r.protein_g); }, 0),
    kcal: eintraege.reduce(function (s, r) { return s + num_(r.kcal); }, 0),
    eintraege: eintraege.map(function (r) { return { id: r.id, label: r.label, protein: num_(r.protein_g), kcal: num_(r.kcal) }; }) } };
  if (kg) {
    // Mifflin-St-Jeor (Mann), Aktivitätsfaktor 1,55 (3x Kraft + Volleyball), +10 % Überschuss für Muskelaufbau.
    var grund = 10 * kg + 6.25 * cm - 5 * alter + 5;
    var bedarf = grund * 1.55;
    res.ziele = { grundumsatz: Math.round(grund), erhalt: Math.round(bedarf), kcal: Math.round(bedarf * 1.1 / 10) * 10,
      protein: Math.round(kg * 1.8), proteinMin: Math.round(kg * 1.6), proteinMax: Math.round(kg * 2.2),
      proMahlzeit: Math.round(kg * 1.8 / 4) };
  }
  return res;
}

function api_sport() {
  ensureSport_();
  var e = einstellungen_();
  var einheiten = readTable_('training_einheiten').sort(function (a, b) { return a.reihenfolge - b.reihenfolge; });
  var uebungen = readTable_('training_uebungen').sort(function (a, b) { return a.reihenfolge - b.reihenfolge; });
  var log = readTable_('training_log');

  var verlauf = {};
  log.forEach(function (l) {
    if (l.gewicht === '' || l.gewicht === null) return;
    (verlauf[l.uebung] = verlauf[l.uebung] || {})[String(l.datum)] = num_(l.gewicht);
  });
  Object.keys(verlauf).forEach(function (k) {
    verlauf[k] = Object.keys(verlauf[k]).sort().map(function (d) { return { datum: d, gewicht: verlauf[k][d] }; });
  });

  var sessions = {};
  log.forEach(function (l) { sessions[l.datum + '|' + l.einheit_id] = { datum: String(l.datum), einheit_id: l.einheit_id }; });
  var sessionList = Object.keys(sessions).map(function (k) { return sessions[k]; }).sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });

  // Bewegtes Gewicht der laufenden Woche (Mo–So): Gewicht × Sätze × mittlere Wiederholungen
  var mo = wochenStart_(heute_()), volumen = 0;
  log.forEach(function (l) {
    if (String(l.datum) < mo) return;
    var w = String(l.wdh).split('-').map(Number), wdh = w.length > 1 ? (w[0] + w[1]) / 2 : (w[0] || 10);
    volumen += num_(l.gewicht) * (num_(l.saetze) || 3) * wdh;
  });

  return {
    einheiten: einheiten.map(function (x) {
      var letzte = sessionList.filter(function (s) { return s.einheit_id === x.id; })[0];
      return { id: x.id, name: x.name, wochentag: num_(x.wochentag), zuletzt: letzte ? letzte.datum : null,
        uebungen: uebungen.filter(function (u) { return u.einheit_id === x.id && (u.aktiv === true || u.aktiv === 'TRUE'); })
          .map(function (u) { return { id: u.id, name: u.name, gewicht: u.gewicht === '' ? null : num_(u.gewicht), saetze: num_(u.saetze) || 3, wdh: String(u.wdh || '8-12'), schritt: num_(u.schritt_kg) || 2.5 }; }) };
    }),
    sessions: sessionList.slice(0, 60),
    verlauf: verlauf,
    woche: { start: mo, absolviert: sessionList.filter(function (s) { return s.datum >= mo; }).length, ziel: einheiten.length, volumen: Math.round(volumen) },
    serie: serie_(sessionList, einheiten.length),
    steigerungen: sportSteigerungen_(uebungen, e),
    einstellungen: { intervallWochen: num_(e.steigerung_intervall_wochen), vorlaufTage: num_(e.steigerung_vorlauf_tage) },
    ernaehrung: ernaehrung_(e),
    heute: heute_()
  };
}

function wochenStart_(datum) {
  var d = new Date(datum + 'T12:00:00'), wd = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - wd);
  return Utilities.formatDate(d, CONFIG.zeitzone, 'yyyy-MM-dd');
}

/** Wochen in Folge (vor der aktuellen), in denen das Wochenziel erreicht wurde. */
function serie_(sessions, ziel) {
  var proWoche = {};
  sessions.forEach(function (s) { var w = wochenStart_(s.datum); proWoche[w] = (proWoche[w] || 0) + 1; });
  var n = 0, w = addTage_(wochenStart_(heute_()), -7);
  while (proWoche[w] >= ziel) { n++; w = addTage_(w, -7); }
  if ((proWoche[wochenStart_(heute_())] || 0) >= ziel) n++;
  return n;
}

/* ---------------------------------------------------------------- */
/* Schreibende API                                                   */
/* ---------------------------------------------------------------- */

/** Übung anlegen oder ändern: {id?, einheit_id, name, gewicht, saetze, wdh, schritt} */
function api_sportSaveUebung(u) {
  ensureSport_();
  var name = String(u.name || '').trim().slice(0, 60);
  if (!name) throw new Error('Name fehlt.');
  var gewicht = u.gewicht === '' || u.gewicht === null || u.gewicht === undefined ? '' : num_(u.gewicht);
  var alle = readTable_('training_uebungen');
  var alt = u.id ? alle.filter(function (x) { return x.id === u.id; })[0] : null;
  var patch = { einheit_id: u.einheit_id, name: name, gewicht: gewicht, saetze: num_(u.saetze) || 3, wdh: "'" + String(u.wdh || '8-12').slice(0, 10), schritt_kg: num_(u.schritt) || 2.5 };
  if (alt) updateById_('training_uebungen', u.id, patch);
  else {
    patch.id = 'u' + Utilities.getUuid().slice(0, 8);
    patch.reihenfolge = alle.filter(function (x) { return x.einheit_id === u.einheit_id; }).length + 1;
    patch.aktiv = true;
    appendRow_('training_uebungen', patch);
  }
  // Gleichnamige Übungen bekommen dasselbe Gewicht; jede Änderung wird protokolliert.
  var altGewicht = alt ? alt.gewicht : (alle.filter(function (x) { return x.name === name; })[0] || {}).gewicht;
  if (gewicht !== '' && String(altGewicht) !== String(gewicht)) {
    alle.filter(function (x) { return x.name === name && x.id !== u.id; }).forEach(function (x) { updateById_('training_uebungen', x.id, { gewicht: gewicht }); });
    appendRow_('training_gewichte', { id: Utilities.getUuid(), datum: heute_(), uebung: name, gewicht_alt: altGewicht === undefined ? '' : altGewicht, gewicht_neu: gewicht });
  }
  return api_sport();
}

function api_sportDeleteUebung(id) {
  updateById_('training_uebungen', id, { aktiv: false });
  return api_sport();
}

/** Training absolviert: protokolliert alle Übungen der Einheit mit den aktuellen Gewichten. */
function api_sportAbsolviert(einheitId, datum) {
  ensureSport_();
  datum = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : heute_();
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    // Doppelte Bestätigung am selben Tag ersetzt den alten Eintrag.
    var sh = db_().getSheetByName('training_log'), data = sh.getDataRange().getValues();
    for (var i = data.length - 1; i >= 1; i--) {
      var d = data[i][1] instanceof Date ? fmtDate_(data[i][1]) : String(data[i][1]);
      if (d === datum && data[i][2] === einheitId) sh.deleteRow(i + 1);
    }
    var now = new Date().toISOString();
    readTable_('training_uebungen').filter(function (u) { return u.einheit_id === einheitId && (u.aktiv === true || u.aktiv === 'TRUE'); })
      .forEach(function (u) {
        appendRow_('training_log', { id: Utilities.getUuid(), datum: datum, einheit_id: einheitId, uebung_id: u.id, uebung: u.name, gewicht: u.gewicht, saetze: u.saetze, wdh: "'" + u.wdh, erstellt_am: now });
      });
  } finally { lock.releaseLock(); }
  return api_sport();
}

function api_sportUndo(einheitId, datum) {
  var sh = db_().getSheetByName('training_log'), data = sh.getDataRange().getValues();
  for (var i = data.length - 1; i >= 1; i--) {
    var d = data[i][1] instanceof Date ? fmtDate_(data[i][1]) : String(data[i][1]);
    if (d === datum && data[i][2] === einheitId) sh.deleteRow(i + 1);
  }
  return api_sport();
}

function api_proteinAdd(p) {
  ensureSport_();
  appendRow_('ernaehrung_log', { id: Utilities.getUuid(), datum: heute_(), protein_g: num_(p.protein), kcal: num_(p.kcal), label: String(p.label || '').slice(0, 60), erstellt_am: new Date().toISOString() });
  return api_sport();
}

function api_proteinDelete(id) {
  deleteById_('ernaehrung_log', id);
  return api_sport();
}

/* ---------------------------------------------------------------- */
/* Hinweis-Regel                                                     */
/* ---------------------------------------------------------------- */

function sportHinweise_(e) {
  if (!hasTable_('training_uebungen')) return [];
  var vorlauf = num_(e.steigerung_vorlauf_tage);
  return sportSteigerungen_(readTable_('training_uebungen'), e)
    .filter(function (s) { return s.tage <= vorlauf; })
    .map(function (s) {
      return { id: 'steigern-' + s.uebung, bereich: 'Gym', stufe: s.tage <= 0 ? 'warnung' : 'info',
        titel: (s.tage <= 0 ? 'Jetzt steigern: ' : 'Bald steigern: ') + s.uebung,
        text: s.gewicht + ' kg → ' + s.naechstes + ' kg' + (s.tage > 0 ? ', in ' + s.tage + (s.tage === 1 ? ' Tag' : ' Tagen') : s.tage < 0 ? ', seit ' + (-s.tage) + ' Tagen fällig' : ', heute fällig') + '. ' + s.einheitenSeither + ' Einheiten seit der letzten Steigerung.',
        faellig: s.faellig, link: '#sport' };
    });
}


/**********************************************************************/
/* Abschnitt: TradeRepublic                                           */
/**********************************************************************/

/**
 * Trade-Republic-Import (halbautomatisch)
 *
 * Ablauf: Transaktionsexport in der Trade-Republic-App erzeugen und die CSV in den
 * Drive-Ordner "Dashboard/importe/traderepublic" legen. importTradeRepublic()
 * läuft täglich per Trigger (einmalig setupTrigger() ausführen) oder über den Button
 * im Dashboard. Doppelte Transaktionen werden über transaction_id erkannt,
 * verarbeitete Dateien landen im Unterordner "verarbeitet".
 *
 * Abgeleitete Tabellen (werden bei jedem Import neu berechnet):
 *   depot_positionen, depot_dividenden; Kennzahlen in meta (tr_*).
 */

var TR_COLUMNS = ['transaction_id', 'datetime', 'date', 'account_type', 'category', 'type', 'asset_class', 'name', 'symbol',
  'shares', 'price', 'amount', 'fee', 'tax', 'currency', 'original_amount', 'original_currency', 'fx_rate', 'description',
  'counterparty_name', 'counterparty_iban', 'payment_reference', 'mcc_code', 'importiert_am'];

/** Für den Button im Dashboard. */
function api_importTradeRepublic() {
  var r = importTradeRepublic();
  var d = api_financeDashboard();
  d.importErgebnis = r;
  return d;
}

function importTradeRepublic() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var folder = DriveApp.getFolderById(CONFIG.folders.importe_traderepublic);
    var done = subfolder_(folder, 'verarbeitet');
    var sheet = ensureSheet_('tr_transaktionen', TR_COLUMNS);
    var known = {};
    if (sheet.getLastRow() > 1) {
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().forEach(function (r) { known[r[0]] = true; });
    }
    var files = folder.getFiles(), neu = [], dateien = 0, now = new Date().toISOString();
    while (files.hasNext()) {
      var f = files.next();
      if (!/\.csv$/i.test(f.getName())) continue;
      var rows = Utilities.parseCsv(f.getBlob().getDataAsString('UTF-8'));
      var header = rows.shift();
      var idx = {};
      header.forEach(function (h, i) { idx[h] = i; });
      if (idx.transaction_id === undefined) throw new Error('Unbekanntes CSV-Format: ' + f.getName());
      rows.forEach(function (r) {
        var id = r[idx.transaction_id];
        if (!id || known[id]) return;
        known[id] = true;
        // Als Text speichern (führendes '), damit Sheets nichts umformatiert.
        neu.push(TR_COLUMNS.map(function (c) {
          if (c === 'importiert_am') return now;
          var v = idx[c] !== undefined ? r[idx[c]] : '';
          return v === '' ? '' : "'" + v;
        }));
      });
      f.moveTo(done);
      dateien++;
    }
    if (neu.length) sheet.getRange(sheet.getLastRow() + 1, 1, neu.length, TR_COLUMNS.length).setValues(neu);
    var kpi = rebuildDepot_();
    setMeta_('tr_letzter_import', now);
    return { dateien: dateien, neueTransaktionen: neu.length, depot: kpi };
  } finally { lock.releaseLock(); }
}

/** Berechnet Positionen, Einstandswerte, Dividenden und Guthaben aus allen Transaktionen. */
function rebuildDepot_() {
  // Gleicher Zeitpunkt (z. B. Umtausch): Abgang (negative Stückzahl) vor Zugang, damit der Einstand übertragen wird.
  var tx = readTable_('tr_transaktionen').sort(function (a, b) {
    if (a.datetime !== b.datetime) return a.datetime < b.datetime ? -1 : 1;
    return num_(a.shares) - num_(b.shares);
  });
  var pos = {}, divs = [], cash = 0, einzahlungen = 0, auszahlungen = 0, zinsen = 0, umtausch = {};
  var p = function (isin, r) {
    return pos[isin] || (pos[isin] = { isin: isin, name: r.name, art: r.asset_class, anzahl: 0, einstand: 0, dividenden: 0, erster_kauf: r.date });
  };
  tx.forEach(function (r) {
    var amount = num_(r.amount), fee = num_(r.fee), tax = num_(r.tax), shares = num_(r.shares);
    cash += amount + fee + tax;
    if (/INBOUND|INPAYMENT/.test(r.type) && r.category === 'CASH') einzahlungen += amount;
    if (/OUTBOUND/.test(r.type)) auszahlungen += -amount;
    if (r.type === 'INTEREST_PAYMENT') zinsen += amount + tax;
    if (!r.symbol) return;

    if (r.category === 'TRADING') {
      var x = p(r.symbol, r); x.name = r.name;
      if (r.type === 'BUY') { x.einstand += -amount - fee; }
      else if (r.type === 'SELL' && x.anzahl > 0) { x.einstand *= Math.max(0, (x.anzahl + shares) / x.anzahl); }
      x.anzahl += shares;
    } else if (r.category === 'CORPORATE_ACTION') {
      var y = p(r.symbol, r);
      // Fusion/Umtausch: Einstandswert vom alten auf das neue Wertpapier übertragen.
      if (/MERGER|SHARE_EXCHANGE/.test(r.type)) {
        if (shares < 0) { umtausch[r.date] = (umtausch[r.date] || 0) + y.einstand; y.einstand = 0; }
        else { y.einstand += umtausch[r.date] || 0; umtausch[r.date] = 0; y.name = r.name; }
      }
      y.anzahl += shares;
    } else if (r.type === 'DIVIDEND' || r.type === 'DISTRIBUTION') {
      var z = p(r.symbol, r);
      z.dividenden += amount + tax;
      divs.push([r.date, r.symbol, r.name, round2_(amount), round2_(tax), round2_(amount + tax), shares]);
    }
  });
  var offen = Object.keys(pos).map(function (k) { return pos[k]; })
    .filter(function (x) { return Math.abs(x.anzahl) > 1e-6; })
    .sort(function (a, b) { return b.einstand - a.einstand; });
  writeTable_('depot_positionen', ['isin', 'name', 'art', 'anzahl', 'einstand', 'dividenden_gesamt', 'erster_kauf'],
    offen.map(function (x) { return [x.isin, x.name, x.art, round4_(x.anzahl), round2_(x.einstand), round2_(x.dividenden), x.erster_kauf]; }));
  writeTable_('depot_dividenden', ['datum', 'isin', 'name', 'brutto', 'steuer', 'netto', 'stueck'], divs);
  var kpi = {
    positionen: offen.length,
    einstand: round2_(offen.reduce(function (s, x) { return s + x.einstand; }, 0)),
    guthaben: round2_(cash),
    einzahlungen: round2_(einzahlungen),
    auszahlungen: round2_(auszahlungen),
    zinsen: round2_(zinsen)
  };
  Object.keys(kpi).forEach(function (k) { setMeta_('tr_' + k, kpi[k]); });
  return kpi;
}

function depotSummary_() {
  if (!hasTable_('depot_positionen')) return null;
  var meta = {};
  readTable_('meta').forEach(function (m) { meta[m.schluessel] = m.wert; });
  var jahr = String(new Date().getFullYear()), divJahr = 0, divMonat = {};
  readTable_('depot_dividenden').forEach(function (d) {
    var dt = String(d.datum);
    if (dt.slice(0, 4) === jahr) { divJahr += num_(d.netto); divMonat[dt.slice(0, 7)] = (divMonat[dt.slice(0, 7)] || 0) + num_(d.netto); }
  });
  return {
    letzterImport: meta.tr_letzter_import || null,
    einstand: num_(meta.tr_einstand),
    guthaben: num_(meta.tr_guthaben),
    zinsen: num_(meta.tr_zinsen),
    dividendenJahr: round2_(divJahr),
    dividendenMonate: divMonat,
    positionen: readTable_('depot_positionen').map(function (x) {
      return { isin: x.isin, name: x.name, art: x.art, anzahl: num_(x.anzahl), einstand: num_(x.einstand), dividenden: num_(x.dividenden_gesamt) };
    })
  };
}

/* ---------- Hilfen ---------- */

function ensureSheet_(name, header) {
  var sh = db_().getSheetByName(name);
  if (!sh) {
    sh = db_().insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function writeTable_(name, header, rows) {
  var sh = ensureSheet_(name, header);
  sh.clearContents();
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, header.length).setValues(rows);
}

function setMeta_(key, value) {
  var sh = ensureSheet_('meta', ['schluessel', 'wert']);
  var keys = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues();
  for (var i = 1; i < keys.length; i++) {
    if (keys[i][0] === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

function subfolder_(folder, name) {
  var it = folder.getFoldersByName(name);
  return it.hasNext() ? it.next() : folder.createFolder(name);
}

function round2_(v) { return Math.round(v * 100) / 100; }
function round4_(v) { return Math.round(v * 10000) / 10000; }


/**********************************************************************/
/* Abschnitt: Depot                                                   */
/**********************************************************************/

/**
 * Depot-Erweiterungen: Dividendenkalender und Rebalancing.
 *
 * Tabellen:
 *   depot_meta         isin, ticker, branche, nasdaq (TRUE = Termine von Nasdaq abrufen)
 *   depot_ziele        branche, ziel_prozent
 *   dividenden_termine isin, ticker, ex_datum, zahl_datum, betrag, waehrung, quelle, abgerufen_am
 *
 * Termine: angekündigte Dividenden (Ex-Tag, Zahltag, Betrag je Aktie) kommen für US-gelistete Werte
 * von der öffentlichen Nasdaq-Webseite (inoffiziell, kann sich ändern). Alles andere wird aus deinen
 * Trade-Republic-Zahlungen der letzten 12 Monate hochgerechnet und als "geschätzt" markiert.
 */

var DEPOT_META_START = [
  ['US57636Q1040', 'MA', 'Finanzen', true], ['US7561091049', 'O', 'Immobilien', true], ['US3703341046', 'GIS', 'Konsum', true],
  ['NL0000235190', 'AIR', 'Industrie', false], ['DK0010244425', 'MAERSK-A', 'Logistik', false], ['US04010L1035', 'ARCC', 'Finanzen', true],
  ['US85254J1025', 'STAG', 'Immobilien', true], ['US3765361080', 'GOOD', 'Immobilien', true], ['US5021751020', 'LTC', 'Immobilien', true],
  ['NL0010273215', 'ASML', 'Technologie', true], ['US8740391003', 'TSM', 'Technologie', true], ['US56035L1044', 'MAIN', 'Finanzen', true],
  ['US4581401001', 'INTC', 'Technologie', true], ['US46625H1005', 'JPM', 'Finanzen', true], ['US00123Q1040', 'AGNC', 'Immobilien', true],
  ['US02209S1033', 'MO', 'Konsum', true], ['GB0004544929', 'IMB', 'Konsum', false], ['US74348T1025', 'PSEC', 'Finanzen', true],
  ['US7427181091', 'PG', 'Konsum', true], ['CA7800871021', 'RY', 'Finanzen', true], ['GB00BP6MXD84', 'SHEL', 'Energie', true]
];
var BRANCHEN = ['Finanzen', 'Immobilien', 'Konsum', 'Technologie', 'Industrie', 'Logistik', 'Energie', 'Gesundheit', 'Versorger', 'Telekommunikation', 'Rohstoffe', 'ETF', 'Unbekannt'];

function ensureDepotMeta_() {
  var sh = ensureSheet_('depot_meta', ['isin', 'ticker', 'branche', 'nasdaq']);
  ensureSheet_('depot_ziele', ['branche', 'ziel_prozent']);
  ensureSheet_('dividenden_termine', ['isin', 'ticker', 'ex_datum', 'zahl_datum', 'betrag', 'waehrung', 'quelle', 'abgerufen_am']);
  if (sh.getLastRow() <= 1) {
    sh.getRange(2, 1, DEPOT_META_START.length, 4).setValues(DEPOT_META_START);
  }
}

function depotMeta_() {
  ensureDepotMeta_();
  var m = {};
  readTable_('depot_meta').forEach(function (r) { m[r.isin] = { ticker: r.ticker, branche: r.branche || 'Unbekannt', nasdaq: r.nasdaq === true || r.nasdaq === 'TRUE' }; });
  return m;
}

/* ---------- Termine abrufen (täglicher Trigger + Button) ---------- */

/**
 * EINMAL im Apps-Script-Editor ausführen (oben Funktion auswählen, dann "Ausführen"),
 * wenn der Dividendenkalender "keine Berechtigung für UrlFetchApp.fetch" meldet.
 * Google fragt dann nach der Freigabe "Verbindung zu einem externen Dienst herstellen".
 * Danach ruft die Funktion die Termine gleich einmal ab.
 */
function berechtigungenFreigeben() {
  UrlFetchApp.fetch('https://api.frankfurter.app/latest?from=USD&to=EUR', { muteHttpExceptions: true });
  DriveApp.getRootFolder();
  var r = aktualisiereDividendenTermine();
  console.log('Freigabe ok. Dividendentermine: ' + r.termine + (r.fehler.length ? ', Fehler: ' + r.fehler.join('; ') : ''));
  return r;
}

function aktualisiereDividendenTermine() {
  var meta = depotMeta_(), rows = [], now = new Date().toISOString(), fehler = [];
  Object.keys(meta).forEach(function (isin) {
    var m = meta[isin];
    if (!m.nasdaq || !m.ticker) return;
    try {
      var res = UrlFetchApp.fetch('https://api.nasdaq.com/api/quote/' + encodeURIComponent(m.ticker) + '/dividends?assetclass=stocks', {
        muteHttpExceptions: true,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept': 'application/json' }
      });
      if (res.getResponseCode() !== 200) throw new Error('HTTP ' + res.getResponseCode());
      var data = JSON.parse(res.getContentText());
      var list = (((data || {}).data || {}).dividends || {}).rows || [];
      list.slice(0, 12).forEach(function (r) {
        var ex = usDate_(r.exOrEffDate), pay = usDate_(r.paymentDate), betrag = parseFloat(String(r.amount).replace(/[^0-9.]/g, ''));
        if (!ex || !(betrag > 0)) return;
        rows.push([isin, m.ticker, ex, pay || '', betrag, 'USD', 'nasdaq', now]);
      });
      Utilities.sleep(300);
    } catch (e) { fehler.push(m.ticker + ': ' + e.message); }
  });
  if (!rows.length && fehler.length) {
    setMeta_('dividenden_termine_fehler', fehler.join('; ').slice(0, 500));
    return { termine: 0, fehler: fehler };  // alte Termine behalten
  }
  writeTable_('dividenden_termine', ['isin', 'ticker', 'ex_datum', 'zahl_datum', 'betrag', 'waehrung', 'quelle', 'abgerufen_am'],
    rows.map(function (r) { return r.map(function (v, i) { return (i === 2 || i === 3) && v ? "'" + v : v; }); }));
  // Wechselkurs USD → EUR (EZB über frankfurter.app)
  try {
    var fx = JSON.parse(UrlFetchApp.fetch('https://api.frankfurter.app/latest?from=USD&to=EUR').getContentText());
    if (fx && fx.rates && fx.rates.EUR) setMeta_('fx_usd_eur', fx.rates.EUR);
  } catch (e) { fehler.push('Wechselkurs: ' + e.message); }
  setMeta_('dividenden_termine_abruf', now);
  setMeta_('dividenden_termine_fehler', fehler.join('; ').slice(0, 500));
  return { termine: rows.length, fehler: fehler };
}

function usDate_(s) {
  var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || ''));
  return m ? m[3] + '-' + m[1] + '-' + m[2] : null;
}

function api_dividendenAktualisieren() {
  var r = aktualisiereDividendenTermine();
  var d = api_depotExtras();
  d.abruf = r;
  return d;
}

/* ---------- Kalender ---------- */

function dividendenKalender_() {
  if (!hasTable_('depot_positionen') || !hasTable_('depot_dividenden')) return { events: [], hinweis: 'Noch kein Depot-Import.' };
  ensureDepotMeta_();
  var heute = heute_(), bis = addTage_(heute, 400), meta = {};
  readTable_('meta').forEach(function (m) { meta[m.schluessel] = m.wert; });
  var fx = num_(meta.fx_usd_eur) || 0.92;
  var pos = {};
  readTable_('depot_positionen').forEach(function (p) { pos[p.isin] = { name: p.name, anzahl: num_(p.anzahl) }; });

  // Historie je ISIN: Netto je Stück, Steuerquote, Zahltage
  var hist = {};
  readTable_('depot_dividenden').forEach(function (d) {
    if (!pos[d.isin]) return;
    var h = hist[d.isin] || (hist[d.isin] = []);
    h.push({ datum: String(d.datum), brutto: num_(d.brutto), netto: num_(d.netto), stueck: num_(d.stueck) });
  });

  // Angekündigte Termine (Nasdaq)
  var termine = {};
  readTable_('dividenden_termine').forEach(function (t) { (termine[t.isin] = termine[t.isin] || []).push(t); });

  var events = [];
  Object.keys(pos).forEach(function (isin) {
    var p = pos[isin], h = (hist[isin] || []).sort(function (a, b) { return a.datum < b.datum ? -1 : 1; });
    var last = h[h.length - 1];
    var steuer = 0.85;
    if (last && last.brutto > 0) steuer = Math.max(0.5, Math.min(1, last.netto / last.brutto));
    var nettoJeStueck = last && last.stueck > 0 ? last.netto / last.stueck : null;

    // Ex→Zahltag-Abstand aus Nasdaq-Historie (Median)
    var t = termine[isin] || [], abst = [];
    t.forEach(function (x) { if (x.zahl_datum) abst.push(Math.round((new Date(x.zahl_datum) - new Date(x.ex_datum)) / 864e5)); });
    abst.sort(function (a, b) { return a - b; });
    var offset = abst.length ? abst[Math.floor(abst.length / 2)] : null;

    var belegt = {};
    t.forEach(function (x) {
      var zahl = String(x.zahl_datum || ''), ex = String(x.ex_datum);
      if ((zahl || ex) < addTage_(heute, -40)) return;
      if ((zahl && zahl < heute) && ex < heute) return;
      var betrag = num_(x.betrag) * (x.waehrung === 'USD' ? fx : 1) * p.anzahl * steuer;
      // Plausibilität: ADRs (z. B. 1 ADR = 2 Aktien) oder Fremdwährungen verzerren den Nasdaq-Betrag.
      // Weicht er stark von deiner letzten echten Zahlung ab, gilt der Wert aus der Historie.
      var histBetrag = nettoJeStueck ? nettoJeStueck * p.anzahl : 0;
      if (histBetrag && (betrag / histBetrag > 1.4 || betrag / histBetrag < 0.6)) betrag = histBetrag;
      events.push({ isin: isin, name: p.name, ex: ex, zahlung: zahl || null, betrag: round2_(betrag), jeAktie: num_(x.betrag), waehrung: x.waehrung, geschaetzt: false });
      belegt[(zahl || ex).slice(0, 7)] = true;
    });

    // Hochrechnung aus den letzten 12 Monaten
    var seit = addTage_(heute, -365);
    h.filter(function (x) { return x.datum >= seit; }).forEach(function (x) {
      var zahl = addTage_(x.datum, 364 - ((new Date(x.datum + 'T12:00:00').getDay() + 6) % 7 === 5 ? 1 : 0));
      if (zahl <= heute) zahl = addTage_(zahl, 364);
      if (zahl > bis || belegt[zahl.slice(0, 7)]) return;
      var betrag = nettoJeStueck ? nettoJeStueck * p.anzahl : x.netto;
      events.push({ isin: isin, name: p.name, ex: offset !== null ? addTage_(zahl, -offset) : null, zahlung: zahl,
        betrag: round2_(betrag), jeAktie: null, waehrung: 'EUR', geschaetzt: true });
      belegt[zahl.slice(0, 7)] = true;
    });
  });
  events.sort(function (a, b) { return (a.zahlung || a.ex) < (b.zahlung || b.ex) ? -1 : 1; });

  var verg = dividendenVergangenheit_(events, heute, meta);
  var fehler = String(meta.dividenden_termine_fehler || '');
  return { events: events, erhalten: verg.erhalten, offen: verg.offen, erster: verg.erster, letzterImport: verg.letzterImport,
    abruf: meta.dividenden_termine_abruf || null, fehler: fehler,
    berechtigungFehlt: /UrlFetchApp|script\.external_request|Berechtigung|permission/i.test(fehler), fx: fx };
}

/**
 * Vergangene Dividenden: echte Zahlungen aus dem Trade-Republic-Import, jeweils mit dem Betrag,
 * den der Kalender vorher dafür angekündigt hatte. Damit die Ankündigung nicht nachträglich
 * mitwandert, wird sie in "dividenden_prognose" eingefroren, sobald der Tag vorbei ist.
 */
function dividendenVergangenheit_(events, heute, meta) {
  var SP = ['isin', 'name', 'datum', 'betrag', 'geschaetzt'];
  var sh = ensureSheet_('dividenden_prognose', SP);
  var alt = readTable_('dividenden_prognose'), prognose = [], gesehen = {};
  // Vergangene Ankündigungen bleiben, wie sie waren; ab heute zählt immer die aktuelle Rechnung.
  alt.forEach(function (r) { var d = String(r.datum).slice(0, 10); if (d < heute) { prognose.push({ isin: String(r.isin), name: String(r.name), datum: d, betrag: num_(r.betrag), geschaetzt: istWahr_(r.geschaetzt) }); gesehen[r.isin + '|' + d] = 1; } });
  var neu = prognose.slice();
  events.forEach(function (ev) { if (ev.zahlung && ev.zahlung >= heute && !gesehen[ev.isin + '|' + ev.zahlung]) { neu.push({ isin: ev.isin, name: ev.name, datum: ev.zahlung, betrag: ev.betrag, geschaetzt: ev.geschaetzt }); gesehen[ev.isin + '|' + ev.zahlung] = 1; } });
  var grenze = addTage_(heute, -800);
  neu = neu.filter(function (x) { return x.datum >= grenze; }).sort(function (a, b) { return a.datum < b.datum ? -1 : 1; });
  var alteZeilen = alt.map(function (r) { return [r.isin, String(r.datum).slice(0, 10), round2_(num_(r.betrag))].join('|'); }).join(';');
  var neueZeilen = neu.map(function (r) { return [r.isin, r.datum, round2_(r.betrag)].join('|'); }).join(';');
  if (alteZeilen !== neueZeilen) {
    try { writeTable_('dividenden_prognose', SP, neu.map(function (x) { return [x.isin, x.name, "'" + x.datum, round2_(x.betrag), x.geschaetzt]; })); }
    catch (e) { console.warn('Dividenden-Prognose: ' + e); }
  }

  var letzterImport = meta.tr_letzter_import ? Utilities.formatDate(new Date(meta.tr_letzter_import), CONFIG.zeitzone, 'yyyy-MM-dd') : null;
  var erhalten = readTable_('depot_dividenden').map(function (d) {
    return { isin: String(d.isin), name: String(d.name), datum: String(d.datum).slice(0, 10), brutto: num_(d.brutto), steuer: num_(d.steuer), netto: num_(d.netto), stueck: num_(d.stueck), erwartet: null, erwartetGeschaetzt: null };
  }).sort(function (a, b) { return a.datum < b.datum ? -1 : 1; });

  // Ankündigung und echte Zahlung zuordnen: gleiche ISIN, höchstens 7 Tage auseinander, nächster Treffer zuerst.
  var tage = function (a, b) { return Math.abs(Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5)); };
  var offen = [];
  prognose.forEach(function (pr) {
    var best = null;
    erhalten.forEach(function (z) { if (z.isin === pr.isin && z.erwartet === null && tage(z.datum, pr.datum) <= 7 && (!best || tage(z.datum, pr.datum) < tage(best.datum, pr.datum))) best = z; });
    if (best) { best.erwartet = round2_(pr.betrag); best.erwartetGeschaetzt = pr.geschaetzt; best.erwartetAm = pr.datum; }
    else offen.push({ isin: pr.isin, name: pr.name, datum: pr.datum, erwartet: round2_(pr.betrag), geschaetzt: pr.geschaetzt,
      status: !letzterImport || pr.datum >= addTage_(letzterImport, -3) ? 'import' : 'fehlt' });
  });
  // Zahlungen aus der Zeit, bevor der Kalender Ankündigungen gespeichert hat: Vergleich mit der Vorzahlung (Netto je Stück × Stück).
  var vorige = {};
  erhalten.forEach(function (z) {
    var v = vorige[z.isin];
    if (z.erwartet === null && v && v.stueck > 0 && z.stueck > 0 && tage(z.datum, v.datum) <= 400) {
      z.erwartet = round2_(v.netto / v.stueck * z.stueck); z.erwartetGeschaetzt = true; z.rueckwirkend = true;
    }
    vorige[z.isin] = z;
  });
  return { erhalten: erhalten, offen: offen, erster: erhalten.length ? erhalten[0].datum.slice(0, 7) : null, letzterImport: letzterImport };
}

/* ---------- Rebalancing ---------- */

function rebalancing_() {
  if (!hasTable_('depot_positionen')) return null;
  var meta = depotMeta_(), ziele = {};
  readTable_('depot_ziele').forEach(function (z) { ziele[z.branche] = num_(z.ziel_prozent); });
  var positionen = readTable_('depot_positionen').map(function (p) {
    var m = meta[p.isin] || { branche: 'Unbekannt', ticker: '' };
    return { isin: p.isin, name: p.name, einstand: num_(p.einstand), branche: m.branche, ticker: m.ticker };
  });
  var summe = positionen.reduce(function (s, p) { return s + p.einstand; }, 0), br = {};
  positionen.forEach(function (p) { br[p.branche] = (br[p.branche] || 0) + p.einstand; });
  return {
    basis: 'einstand', summe: round2_(summe), branchenListe: BRANCHEN,
    branchen: Object.keys(br).concat(Object.keys(ziele).filter(function (z) { return !br[z]; })).map(function (b) {
      return { branche: b, wert: round2_(br[b] || 0), ist: summe ? (br[b] || 0) / summe * 100 : 0, ziel: ziele[b] !== undefined ? ziele[b] : null };
    }).sort(function (a, b) { return b.wert - a.wert; }),
    positionen: positionen
  };
}

function api_depotExtras() {
  var kal = dividendenKalender_(), fsa = null;
  try { fsa = freistellung_(kal); } catch (e) { console.warn('Freistellungsauftrag: ' + e); }
  return { kalender: kal, rebalancing: rebalancing_(), freistellung: fsa };
}

/* ---------- Freistellungsauftrag ---------- */

/**
 * Wie viel des Freistellungsauftrags bei Trade Republic ist im Kalenderjahr verbraucht?
 * Rechnet aus allen importierten Transaktionen: Dividenden brutto (vor Quellensteuer), Zinsen,
 * realisierte Gewinne und Verluste aus Verkäufen (Durchschnitts-Einstand).
 * Vereinfachungen: Aktienfonds und ETFs mit 30 % Teilfreistellung, Aktienverluste nur gegen
 * Aktiengewinne, Krypto zählt nicht (privates Veräußerungsgeschäft), Vorabpauschale fehlt.
 */
function freistellung_(kal) {
  if (!hasTable_('tr_transaktionen')) return null;
  var e = einstellungen_(), pausch = num_(e.freistellung_tr) || 0, gesamt = num_(e.freistellung_gesamt) || 1000;
  var fonds = function (r) { return /FUND|ETF|ETP/i.test(String(r.asset_class || '')); };
  var krypto = function (r) { return /CRYPTO/i.test(String(r.asset_class || '')); };
  var tx = readTable_('tr_transaktionen').sort(function (a, b) {
    if (a.datetime !== b.datetime) return a.datetime < b.datetime ? -1 : 1;
    return num_(a.shares) - num_(b.shares);
  });
  var pos = {}, umtausch = {}, jahre = {};
  var J = function (d) { var y = String(d).slice(0, 4); return jahre[y] || (jahre[y] = { jahr: y, dividenden: 0, dividendenBrutto: 0, dividendenNetto: 0, zinsen: 0, aktienGewinne: 0, aktienVerluste: 0, sonstigeGewinne: 0, steuer: 0 }); };
  tx.forEach(function (r) {
    var amount = num_(r.amount), fee = num_(r.fee), tax = num_(r.tax), shares = num_(r.shares), j = J(r.date);
    if (r.type === 'INTEREST_PAYMENT') { j.zinsen += amount; j.steuer += tax; return; }
    if (!r.symbol || krypto(r)) return;
    var p = pos[r.symbol] || (pos[r.symbol] = { anzahl: 0, einstand: 0 });
    var faktor = fonds(r) ? 0.7 : 1;
    if (r.category === 'TRADING') {
      if (r.type === 'BUY') { p.einstand += -amount - fee; p.anzahl += shares; }
      else if (r.type === 'SELL') {
        var anteil = p.anzahl > 0 ? Math.min(1, -shares / p.anzahl) : 0, kosten = p.einstand * anteil;
        var g = (amount + fee - kosten) * faktor;
        if (fonds(r)) j.sonstigeGewinne += g; else if (g >= 0) j.aktienGewinne += g; else j.aktienVerluste += g;
        j.steuer += tax;
        p.einstand -= kosten; p.anzahl += shares;
      }
    } else if (r.category === 'CORPORATE_ACTION') {
      if (/MERGER|SHARE_EXCHANGE/.test(r.type)) {
        if (shares < 0) { umtausch[r.date] = (umtausch[r.date] || 0) + p.einstand; p.einstand = 0; }
        else { p.einstand += umtausch[r.date] || 0; umtausch[r.date] = 0; }
      }
      p.anzahl += shares;
    } else if (r.type === 'DIVIDEND' || r.type === 'DISTRIBUTION') {
      j.dividenden += amount * faktor; j.dividendenBrutto += amount; j.dividendenNetto += amount + tax; j.steuer += tax;
    }
  });
  var auswerten = function (j) {
    var allg = j.dividenden + j.zinsen + j.sonstigeGewinne, aktien = j.aktienGewinne + j.aktienVerluste;
    var pflichtig = aktien >= 0 ? Math.max(0, allg + aktien) : Math.max(0, allg);
    return { jahr: j.jahr, dividenden: round2_(j.dividenden), dividendenBrutto: round2_(j.dividendenBrutto), zinsen: round2_(j.zinsen),
      gewinne: round2_(j.aktienGewinne + j.sonstigeGewinne), verluste: round2_(j.aktienVerluste), aktienVerlusttopf: round2_(Math.min(0, aktien)),
      ertraege: round2_(pflichtig), genutzt: round2_(Math.min(pausch, pflichtig)), ueber: round2_(Math.max(0, pflichtig - pausch)), steuer: round2_(j.steuer) };
  };
  var heute = heute_(), jahr = heute.slice(0, 4), akt = auswerten(J(heute));
  var rohAkt = J(heute);

  // Hochrechnung bis Jahresende: angekündigte/geschätzte Dividenden laut Kalender (netto → brutto) + Zinsen im bisherigen Tempo
  var quote = rohAkt.dividendenBrutto > 0 ? Math.max(0.5, Math.min(1, rohAkt.dividendenNetto / rohAkt.dividendenBrutto)) : 0.85;
  var restDiv = 0;
  try { (kal || dividendenKalender_()).events.forEach(function (ev) { if (ev.zahlung && ev.zahlung > heute && ev.zahlung.slice(0, 4) === jahr) restDiv += ev.betrag / quote; }); } catch (err) {}
  var monat = +heute.slice(5, 7), tag = +heute.slice(8, 10);
  var anteilJahr = Math.max(0.05, ((monat - 1) + tag / 31) / 12);
  var restZinsen = rohAkt.zinsen / anteilJahr * (1 - anteilJahr);
  var prognose = round2_(akt.ertraege + restDiv + restZinsen);

  // Nächste 12 Monate: Dividenden brutto und Zinsen der letzten 12 Monate als Maßstab
  var seit = addTage_(heute, -365), div12 = 0, zins12 = 0;
  tx.forEach(function (r) {
    if (String(r.date) < seit || krypto(r)) return;
    if (r.type === 'DIVIDEND' || r.type === 'DISTRIBUTION') div12 += num_(r.amount) * (fonds(r) ? 0.7 : 1);
    if (r.type === 'INTEREST_PAYMENT') zins12 += num_(r.amount);
  });
  var lauf = round2_(div12 + zins12);

  return {
    jahr: jahr, pauschbetrag: pausch, gesamt: gesamt, rest: round2_(Math.max(0, pausch - akt.ertraege)),
    quote: pausch ? akt.genutzt / pausch : 0, aktuell: akt, prognoseJahresende: prognose,
    laufend12: lauf, empfehlung: lauf > pausch ? Math.min(gesamt, Math.ceil(lauf / 50) * 50) : null,
    steuerSatz: 0.26375,
    jahre: Object.keys(jahre).sort().map(function (y) { return auswerten(jahre[y]); })
  };
}

function freistellungHinweise_(e) {
  var f = freistellung_();
  if (!f || !f.pauschbetrag) return [];
  var out = [];
  if (f.quote >= 1) out.push({ id: 'fsa-voll-' + f.jahr, bereich: 'Aktien & Depot', stufe: 'warnung', titel: 'Freistellungsauftrag ' + f.jahr + ' ausgeschöpft',
    text: 'Ab jetzt behält Trade Republic Abgeltungsteuer ein. Erträge über dem Freibetrag: ca. ' + Math.round(f.aktuell.ueber) + ' €.', link: '#aktien' });
  else if (f.quote >= 0.9 || f.prognoseJahresende > f.pauschbetrag) out.push({ id: 'fsa-knapp-' + f.jahr, bereich: 'Aktien & Depot', stufe: 'info',
    titel: 'Freistellungsauftrag ' + Math.round(f.quote * 100) + ' % genutzt', text: 'Noch ' + Math.round(f.rest) + ' € frei. Hochgerechnet bis Jahresende ' + Math.round(f.prognoseJahresende) + ' € Erträge.', link: '#aktien' });
  return out;
}

function api_depotSaveMeta(isin, patch) {
  ensureDepotMeta_();
  var b = BRANCHEN.indexOf(patch.branche) >= 0 ? patch.branche : 'Unbekannt';
  if (!updateById_('depot_meta', isin, { branche: b, ticker: String(patch.ticker || '').slice(0, 15) })) {
    appendRow_('depot_meta', { isin: isin, ticker: String(patch.ticker || '').slice(0, 15), branche: b, nasdaq: false });
  }
  return api_depotExtras();
}

function api_depotSaveZiele(liste) {
  var rows = (liste || []).filter(function (z) { return BRANCHEN.indexOf(z.branche) >= 0 && num_(z.ziel) > 0; })
    .map(function (z) { return [z.branche, Math.min(100, num_(z.ziel))]; });
  writeTable_('depot_ziele', ['branche', 'ziel_prozent'], rows);
  return api_depotExtras();
}

/* ---------- Hinweise ---------- */

function dividendenHinweise_(e) {
  var modus = String(e.dividenden_hinweise || 'beide');
  if (modus === 'aus' || !hasTable_('depot_dividenden')) return [];
  var vorlauf = num_(e.dividenden_vorlauf_tage) || 3, heute = heute_(), out = [];
  dividendenKalender_().events.forEach(function (ev) {
    if ((modus === 'ex' || modus === 'beide') && ev.ex) {
      var t = tageBis_(ev.ex);
      if (t >= 0 && t <= vorlauf) out.push({ id: 'ex-' + ev.isin + ev.ex, bereich: 'Aktien & Depot', stufe: 'info',
        titel: 'Ex-Tag ' + ev.name + (t === 0 ? ' heute' : ' in ' + t + (t === 1 ? ' Tag' : ' Tagen')) + (ev.geschaetzt ? ' (geschätzt)' : ''),
        text: 'Wer bis zum Vortag hält, bekommt ca. ' + ev.betrag.toFixed(2).replace('.', ',') + ' € netto.', faellig: ev.ex, link: '#aktien' });
    }
    if ((modus === 'zahlung' || modus === 'beide') && ev.zahlung) {
      var z = tageBis_(ev.zahlung);
      if (z >= 0 && z <= 1) out.push({ id: 'pay-' + ev.isin + ev.zahlung, bereich: 'Aktien & Depot', stufe: 'info',
        titel: 'Dividende ' + ev.name + (z === 0 ? ' heute' : ' morgen'), text: 'Erwartet ca. ' + ev.betrag.toFixed(2).replace('.', ',') + ' € netto' + (ev.geschaetzt ? ' (geschätzt).' : '.'), faellig: ev.zahlung, link: '#aktien' });
    }
  });
  return out;
}


/**********************************************************************/
/* Abschnitt: Einkauf                                                 */
/**********************************************************************/

/**
 * Einkauf & Essen: Basis-Bestellung für den REWE Lieferservice.
 *
 * REWE bietet keine offizielle Schnittstelle für Bestellungen. Das Dashboard bestellt deshalb
 * nicht selbst, sondern hält deine Standard-Liste, erinnert im gewählten Rhythmus und öffnet
 * je Artikel die passende Suche im REWE-Shop. Bestellt und bezahlt wird in deinem REWE-Konto.
 *
 * Tabellen:
 *   einkauf_basis  id, artikel, menge, kategorie, notiz, aktiv, reihenfolge
 *   meta           einkauf_letzte_bestellung, einkauf_bestellungen (Anzahl)
 */

var EINKAUF_START = [
  ['Tofu natur', '4 Pck.', 'Protein'], ['Sojadrink ungesüßt', '6 l', 'Protein'], ['Rote Linsen', '2 × 500 g', 'Protein'],
  ['Kichererbsen (Dose)', '4 Dosen', 'Protein'], ['Haferflocken', '2 × 500 g', 'Basis'], ['Vollkornreis', '1 kg', 'Basis'],
  ['Vollkornnudeln', '2 × 500 g', 'Basis'], ['Bananen', '1 Bund', 'Obst & Gemüse'], ['TK-Brokkoli', '2 × 750 g', 'Obst & Gemüse'],
  ['Erdnussmus', '1 Glas', 'Basis']
];

function ensureEinkauf_() {
  var sh = ensureSheet_('einkauf_basis', ['id', 'artikel', 'menge', 'kategorie', 'notiz', 'aktiv', 'reihenfolge']);
  if (sh.getLastRow() <= 1) {
    sh.getRange(2, 1, EINKAUF_START.length, 7).setValues(EINKAUF_START.map(function (a, i) {
      return ['k' + Utilities.getUuid().slice(0, 8), a[0], "'" + a[1], a[2], '', true, i + 1];
    }));
  }
}

function einkaufMeta_() {
  var m = {};
  if (hasTable_('meta')) readTable_('meta').forEach(function (r) { m[r.schluessel] = r.wert; });
  return m;
}

function einkaufStatus_(e) {
  var m = einkaufMeta_(), rhythmus = num_(e.einkauf_rhythmus_tage) || 7;
  var letzte = m.einkauf_letzte_bestellung ? String(m.einkauf_letzte_bestellung).slice(0, 10) : null;
  var naechste = letzte ? addTage_(letzte, rhythmus) : null;
  return { letzte: letzte, naechste: naechste, tage: naechste ? tageBis_(naechste) : null, rhythmus: rhythmus,
    anzahl: num_(m.einkauf_bestellungen) };
}

function api_einkauf() {
  ensureEinkauf_();
  var e = einstellungen_();
  var liste = readTable_('einkauf_basis').filter(function (r) { return r.aktiv === true || r.aktiv === 'TRUE'; })
    .sort(function (a, b) { return num_(a.reihenfolge) - num_(b.reihenfolge); })
    .map(function (r) { return { id: r.id, artikel: String(r.artikel), menge: String(r.menge || ''), kategorie: String(r.kategorie || ''), notiz: String(r.notiz || '') }; });
  return { liste: liste, status: einkaufStatus_(e), shop: 'https://www.rewe.de/shop/' };
}

/** Artikel anlegen/ändern: {id?, artikel, menge, kategorie, notiz} */
function api_einkaufSave(a) {
  ensureEinkauf_();
  var artikel = String(a.artikel || '').trim().slice(0, 80);
  if (!artikel) throw new Error('Artikel fehlt.');
  var patch = { artikel: artikel, menge: "'" + String(a.menge || '').slice(0, 30), kategorie: String(a.kategorie || 'Sonstiges').slice(0, 40),
    notiz: String(a.notiz || '').slice(0, 120), aktiv: true };
  if (!a.id || !updateById_('einkauf_basis', a.id, patch)) {
    patch.id = 'k' + Utilities.getUuid().slice(0, 8);
    patch.reihenfolge = readTable_('einkauf_basis').length + 1;
    appendRow_('einkauf_basis', patch);
  }
  return api_einkauf();
}

function api_einkaufDelete(id) {
  ensureEinkauf_();
  deleteById_('einkauf_basis', id);
  return api_einkauf();
}

/** Bestellung bei REWE erledigt: setzt den Rhythmus neu. */
function api_einkaufBestellt() {
  var m = einkaufMeta_();
  setMeta_('einkauf_letzte_bestellung', "'" + heute_());
  setMeta_('einkauf_bestellungen', num_(m.einkauf_bestellungen) + 1);
  return api_einkauf();
}

function einkaufHinweise_(e) {
  if (!hasTable_('einkauf_basis')) return [];
  var s = einkaufStatus_(e);
  if (s.tage === null || s.tage > 1) return [];
  return [{ id: 'einkauf-' + s.naechste, bereich: 'Einkauf & Essen', stufe: s.tage < 0 ? 'warnung' : 'info',
    titel: s.tage < 0 ? 'REWE-Bestellung überfällig' : (s.tage === 0 ? 'REWE-Bestellung heute fällig' : 'REWE-Bestellung morgen fällig'),
    text: 'Basis-Liste öffnen und im REWE-Shop bestellen.', faellig: s.naechste, link: '#einkauf' }];
}


/**********************************************************************/
/* Abschnitt: Immobilien                                              */
/**********************************************************************/

/**
 * Immobilien: Portfolio, Finanzierung, Unterlagen und Kalkulationen.
 *
 * Tabellen (Prozentwerte als Dezimalzahl, z. B. 0.0479):
 *   immobilien          Stammdaten und Annahmen je Objekt; status = bestand | kalkulation
 *   immo_darlehen       Darlehen je Objekt (Annuität: Rate = Summe × (Zins + Tilgung) / 12, falls keine Rate angegeben)
 *   immo_investitionen  Anfängliche Investitionen (steuerlich: sofort | aktivieren)
 *   immo_kosten         Laufende Bewirtschaftungskosten pro Monat (umlagefaehig TRUE/FALSE)
 *
 * Gerechnet wird im Frontend (Immobilien.html), damit der Kalkulator live reagiert.
 * Unterlagen liegen in Drive unter Dashboard/dokumente/immobilien/<Kürzel>/.
 */

var IMMO_SPALTEN = ['id', 'kuerzel', 'name', 'adresse', 'status', 'art', 'kaufdatum', 'wohnflaeche', 'garage', 'kaufpreis',
  'makler_pct', 'notar_pct', 'grundbuch_pct', 'grest_pct', 'sonstige_nk_pct', 'kaltmiete', 'umlagefaehig_miete',
  'afa_satz', 'gebaeudeanteil', 'mietausfall_pct', 'ihr_qm_jahr', 'weg_ruecklage', 'kostensteigerung', 'mietsteigerung',
  'wertsteigerung', 'grenzsteuersatz', 'eigenkapital', 'notiz', 'ordner_id', 'geaendert_am'];
var IMMO_KIND = {
  immo_darlehen: ['id', 'immobilie_id', 'name', 'summe', 'zins', 'tilgung', 'rate', 'zinsbindung_bis', 'start'],
  immo_investitionen: ['id', 'immobilie_id', 'was', 'kosten', 'steuerlich', 'wert', 'datum'],
  immo_kosten: ['id', 'immobilie_id', 'name', 'betrag', 'umlagefaehig']
};
var IMMO_TEXT = ['id', 'kuerzel', 'name', 'adresse', 'status', 'art', 'kaufdatum', 'garage', 'notiz', 'ordner_id', 'geaendert_am',
  'immobilie_id', 'was', 'steuerlich', 'datum', 'zinsbindung_bis', 'start'];
var IMMO_UNTERORDNER = ['Kaufvertrag & Grundbuch', 'Finanzierung', 'Mietvertrag & Mieter', 'WEG & Hausgeld', 'Steuer', 'Rechnungen & Handwerker', 'Kalkulation'];

/** Erste Immobilie aus „Finale Berechnung.xlsx“ (Stand 12.12.2026). */
var IMMO_START = {
  id: 'i1', kuerzel: 'BoEl19', name: 'BoEl19', adresse: 'Musterstraße 123, 45678 Musterstadt', status: 'bestand', art: 'Eigentumswohnung',
  kaufdatum: '2026-10-09', wohnflaeche: 60, garage: 'nein', kaufpreis: 379700,
  makler_pct: 0, notar_pct: 0.01, grundbuch_pct: 0.005, grest_pct: 0.035, sonstige_nk_pct: 0,
  kaltmiete: 1960, umlagefaehig_miete: 100, afa_satz: 0.04, gebaeudeanteil: 0.8915, mietausfall_pct: 0.03, ihr_qm_jahr: 12,
  weg_ruecklage: 0, kostensteigerung: 0.01, mietsteigerung: 0.02, wertsteigerung: 0.02, grenzsteuersatz: 0.35, eigenkapital: 19500,
  notiz: 'Übernommen aus „Finale Berechnung.xlsx“. Adresse bitte ergänzen.',
  darlehen: [{ name: 'Darlehen I', summe: 350700, zins: 0.0479, tilgung: 0.01, rate: 1688.75 },
    { name: 'Darlehen II', summe: 39000, zins: 0.0874, tilgung: 0.02, rate: 349.05 }],
  investitionen: [{ was: 'Sofort nach Kauf', kosten: 61000, steuerlich: 'sofort', wert: 0 }],
  kosten: [{ name: 'Hausgeld (umlagefähiger Teil)', betrag: 100, umlagefaehig: true },
    { name: 'Hausgeld (nicht umlagefähiger Teil)', betrag: 70, umlagefaehig: false },
    { name: 'SEV-Verwaltung', betrag: 132, umlagefaehig: false },
    { name: 'Rechtsschutzversicherung', betrag: 30, umlagefaehig: false }]
};

function ensureImmo_() {
  var neu = !hasTable_('immobilien');
  ensureSheet_('immobilien', IMMO_SPALTEN);
  Object.keys(IMMO_KIND).forEach(function (t) { ensureSheet_(t, IMMO_KIND[t]); });
  if (neu) speichereImmo_(IMMO_START);
}

function immoWert_(k, v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v;
  if (IMMO_TEXT.indexOf(k) >= 0) return v === '' ? '' : "'" + String(v).slice(0, 300);
  var x = Number(v);
  return isFinite(x) ? x : '';
}

function speichereImmo_(o) {
  var id = o.id || ('i' + Utilities.getUuid().slice(0, 8));
  var row = {};
  IMMO_SPALTEN.forEach(function (k) { row[k] = immoWert_(k, o[k]); });
  row.id = "'" + id; row.geaendert_am = "'" + new Date().toISOString();
  row.status = o.status === 'bestand' ? 'bestand' : 'kalkulation';
  if (!updateById_('immobilien', id, row)) appendRow_('immobilien', row);
  var kinder = { immo_darlehen: o.darlehen, immo_investitionen: o.investitionen, immo_kosten: o.kosten };
  Object.keys(kinder).forEach(function (t) {
    var rest = readTable_(t).filter(function (r) { return String(r.immobilie_id) !== String(id); });
    var neu = (kinder[t] || []).slice(0, 20).map(function (c) {
      var r = {}; IMMO_KIND[t].forEach(function (k) { r[k] = c[k]; });
      r.id = c.id || (t.charAt(5) + Utilities.getUuid().slice(0, 8)); r.immobilie_id = id;
      return r;
    });
    writeTable_(t, IMMO_KIND[t], rest.concat(neu).map(function (r) {
      return IMMO_KIND[t].map(function (k) { return immoWert_(k, r[k]); });
    }));
  });
  return id;
}

function bool_(v) { return v === true || v === 'TRUE' || v === 'true'; }

function api_immobilien() {
  ensureImmo_();
  var kinder = {};
  Object.keys(IMMO_KIND).forEach(function (t) {
    readTable_(t).forEach(function (r) {
      var k = kinder[r.immobilie_id] || (kinder[r.immobilie_id] = { immo_darlehen: [], immo_investitionen: [], immo_kosten: [] });
      if (t === 'immo_kosten') r.umlagefaehig = bool_(r.umlagefaehig);
      k[t].push(r);
    });
  });
  var liste = readTable_('immobilien').map(function (r) {
    var k = kinder[r.id] || { immo_darlehen: [], immo_investitionen: [], immo_kosten: [] };
    r.darlehen = k.immo_darlehen; r.investitionen = k.immo_investitionen; r.kosten = k.immo_kosten;
    return r;
  });
  return { liste: liste, heute: heute_(), unterordner: IMMO_UNTERORDNER };
}

function api_immoSave(o) {
  ensureImmo_();
  if (!o || !String(o.name || o.kuerzel || '').trim()) throw new Error('Bitte einen Namen oder ein Kürzel angeben.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var id = speichereImmo_(o); } finally { lock.releaseLock(); }
  var r = api_immobilien(); r.gespeichert = id;
  return r;
}

function api_immoDelete(id) {
  ensureImmo_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    deleteById_('immobilien', id);
    Object.keys(IMMO_KIND).forEach(function (t) {
      writeTable_(t, IMMO_KIND[t], readTable_(t).filter(function (r) { return String(r.immobilie_id) !== String(id); })
        .map(function (r) { return IMMO_KIND[t].map(function (k) { return immoWert_(k, r[k]); }); }));
    });
  } finally { lock.releaseLock(); }
  return api_immobilien();   // Drive-Ordner bleibt bewusst erhalten
}

/* ---------- Unterlagen in Drive ---------- */

function immoOrdner_(id) {
  var r = readTable_('immobilien').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Immobilie nicht gefunden.');
  if (r.ordner_id) { try { return DriveApp.getFolderById(r.ordner_id); } catch (e) { /* neu anlegen */ } }
  var basis = subfolder_(DriveApp.getFolderById(CONFIG.folders.dokumente), 'immobilien');
  var name = String(r.kuerzel || r.name || id).replace(/[\\/:*?"<>|]/g, '-');
  var f = subfolder_(basis, name);
  IMMO_UNTERORDNER.forEach(function (u) { subfolder_(f, u); });
  updateById_('immobilien', id, { ordner_id: "'" + f.getId() });
  return f;
}

function api_immoDokumente(id) {
  var f = immoOrdner_(id), out = [];
  var dateien = function (ordner, pfad) {
    var it = ordner.getFiles();
    while (it.hasNext()) {
      var d = it.next();
      out.push({ name: d.getName(), url: d.getUrl(), ordner: pfad, groesse: d.getSize(), datum: Utilities.formatDate(d.getLastUpdated(), CONFIG.zeitzone, 'yyyy-MM-dd') });
    }
  };
  dateien(f, '');
  var sub = f.getFolders(), ordner = [];
  while (sub.hasNext()) { var s = sub.next(); ordner.push({ name: s.getName(), url: s.getUrl() }); dateien(s, s.getName()); }
  ordner.sort(function (a, b) { return IMMO_UNTERORDNER.indexOf(a.name) - IMMO_UNTERORDNER.indexOf(b.name); });
  return { url: f.getUrl(), ordner: ordner, dateien: out.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }) };
}

/** Upload aus der App: Datei als Base64, max. ca. 20 MB. */
function api_immoUpload(id, unterordner, name, mime, base64) {
  if (!base64 || base64.length > 28e6) throw new Error('Datei fehlt oder ist größer als 20 MB.');
  var f = immoOrdner_(id);
  var ziel = IMMO_UNTERORDNER.indexOf(unterordner) >= 0 ? subfolder_(f, unterordner) : f;
  var sauber = String(name || 'Dokument').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120);
  ziel.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'application/octet-stream', sauber));
  return api_immoDokumente(id);
}

/* ---------- Hinweise ---------- */

function immoHinweise_(e) {
  if (!hasTable_('immobilien')) return [];
  var immo = {}, out = [], heute = heute_();
  readTable_('immobilien').forEach(function (r) { if (r.status === 'bestand') immo[r.id] = r; });
  readTable_('immo_darlehen').forEach(function (d) {
    var i = immo[d.immobilie_id];
    if (!i || !d.zinsbindung_bis) return;
    var t = tageBis_(String(d.zinsbindung_bis).slice(0, 10));
    if (t >= 0 && t <= 365) out.push({ id: 'zinsbindung-' + d.id, bereich: 'Immobilien', stufe: t <= 120 ? 'dringend' : 'warnung',
      titel: 'Zinsbindung ' + (d.name || 'Darlehen') + ' (' + (i.kuerzel || i.name) + ') endet in ' + Math.round(t / 30) + ' Monaten',
      text: 'Jetzt Anschlussfinanzierung vergleichen, ein Forward-Darlehen ist meist bis zu 5 Jahre vorher möglich.', faellig: String(d.zinsbindung_bis).slice(0, 10), link: '#immobilien' });
  });
  // 15-%-Grenze für anschaffungsnahe Herstellungskosten (3 Jahre nach Kauf)
  var inv = {};
  readTable_('immo_investitionen').forEach(function (x) { if (immo[x.immobilie_id] && x.steuerlich === 'sofort') inv[x.immobilie_id] = (inv[x.immobilie_id] || 0) + num_(x.kosten); });
  Object.keys(inv).forEach(function (id) {
    var i = immo[id], kauf = String(i.kaufdatum).slice(0, 10), ende = (+kauf.slice(0, 4) + 3) + kauf.slice(4);
    if (heute > ende) return;
    var nk = num_(i.makler_pct) + num_(i.notar_pct) + num_(i.grundbuch_pct) + num_(i.grest_pct) + num_(i.sonstige_nk_pct);
    var grenze = 0.15 * num_(i.gebaeudeanteil) * num_(i.kaufpreis) * (1 + nk) * 1.19;
    if (inv[id] > grenze) out.push({ id: 'grenze15-' + id, bereich: 'Immobilien', stufe: 'dringend',
      titel: (i.kuerzel || i.name) + ': 15-%-Grenze überschritten',
      text: 'Renovierung ' + Math.round(inv[id]).toLocaleString('de-DE') + ' € von ' + Math.round(grenze).toLocaleString('de-DE') + ' € bis ' + ende.split('-').reverse().join('.') + '. Darüber wird alles über die AfA abgeschrieben statt sofort.',
      faellig: ende, link: '#immobilien' });
  });
  return out;
}


/**********************************************************************/
/* Abschnitt: Ziele                                                   */
/**********************************************************************/

/**
 * Ziele-Modul: Jahresziele mit Fortschritt, für jedes Jahr bearbeitbar.
 *
 * Tabelle (wird beim ersten Aufruf angelegt):
 *   ziele  id, jahr, titel, bereich, art, quelle, start, ziel, stand, einheit, erledigt, notiz, reihenfolge, erstellt_am, geaendert_am
 *
 * art:    'zahl'     = messbar (Start → Ziel, aktueller Stand)
 *         'erledigt' = Ja/Nein-Ziel (z. B. „Halbmarathon laufen“)
 * quelle: ''         = Stand trägst du selbst ein
 *         sonst wird der Stand automatisch aus den Daten des Dashboards berechnet (siehe ZIEL_QUELLEN).
 */

var ZIELE_SPALTEN = ['id', 'jahr', 'titel', 'bereich', 'art', 'quelle', 'start', 'ziel', 'stand', 'einheit', 'erledigt', 'notiz', 'reihenfolge', 'erstellt_am', 'geaendert_am'];

var ZIEL_QUELLEN = {
  vermoegen: { name: 'Vermögen (letzter Snapshot im Jahr)', einheit: '€' },
  training: { name: 'Gym-Einheiten im Jahr', einheit: 'Einheiten' },
  dividenden: { name: 'Dividenden netto im Jahr', einheit: '€' }
};

function ensureZiele_() { ensureSheet_('ziele', ZIELE_SPALTEN); }

/** Automatischer Stand je Quelle und Jahr. Wird pro Aufruf nur einmal gerechnet. */
function zielQuellenWerte_(jahre) {
  var out = {};
  jahre.forEach(function (j) { out[j] = {}; });
  try {
    var reihe = vermoegen_().reihe;
    jahre.forEach(function (j) {
      var imJahr = reihe.filter(function (r) { return r.monat.slice(0, 4) === String(j); });
      var vorher = reihe.filter(function (r) { return r.monat.slice(0, 4) < String(j); });
      out[j].vermoegen = imJahr.length ? imJahr[imJahr.length - 1].gesamt : null;
      out[j].vermoegen_start = vorher.length ? vorher[vorher.length - 1].gesamt : null;
    });
  } catch (e) { console.warn('Ziele/Vermögen: ' + e); }
  try {
    var div = {};
    dividenden_().forEach(function (d) { div[d.jahr] = d.betrag; });
    jahre.forEach(function (j) { out[j].dividenden = div[String(j)] || 0; });
  } catch (e) { console.warn('Ziele/Dividenden: ' + e); }
  try {
    if (hasTable_('training_log')) {
      var sessions = {};
      readTable_('training_log').forEach(function (l) { sessions[String(l.datum) + '|' + l.einheit_id] = String(l.datum).slice(0, 4); });
      var proJahr = {};
      Object.keys(sessions).forEach(function (k) { proJahr[sessions[k]] = (proJahr[sessions[k]] || 0) + 1; });
      jahre.forEach(function (j) { out[j].training = proJahr[String(j)] || 0; });
    } else jahre.forEach(function (j) { out[j].training = 0; });
  } catch (e) { console.warn('Ziele/Training: ' + e); }
  return out;
}

function istWahr_(v) { return v === true || v === 'TRUE' || v === 'true' || v === 1; }
function leer_(v) { return v === '' || v === null || v === undefined; }

/** Alles für die Ziele-Seite und das Dashboard. */
function api_ziele() {
  ensureZiele_();
  var heute = heute_(), jahr = +heute.slice(0, 4);
  var rows = readTable_('ziele');
  var jahre = {};
  jahre[jahr] = 1; jahre[jahr + 1] = 1;
  rows.forEach(function (r) { if (num_(r.jahr)) jahre[num_(r.jahr)] = 1; });
  var jahrListe = Object.keys(jahre).map(Number).sort();
  var qw = zielQuellenWerte_(jahrListe);

  // Anteil des Jahres, der schon vergangen ist (für die Soll-Markierung)
  var d = new Date(heute + 'T12:00:00'), jan1 = new Date(jahr, 0, 1, 12), dez31 = new Date(jahr, 11, 31, 12);
  var anteilJahr = (d - jan1) / (dez31 - jan1);

  var ziele = rows.map(function (r) {
    var j = num_(r.jahr), art = r.art === 'erledigt' ? 'erledigt' : 'zahl', quelle = ZIEL_QUELLEN[r.quelle] ? r.quelle : '';
    var start = leer_(r.start) ? null : num_(r.start), ziel = leer_(r.ziel) ? null : num_(r.ziel);
    var stand = leer_(r.stand) ? null : num_(r.stand), erledigt = istWahr_(r.erledigt);
    if (quelle && qw[j]) {
      stand = qw[j][quelle] === undefined ? null : qw[j][quelle];
      if (quelle === 'vermoegen' && start === null) start = qw[j].vermoegen_start;
    }
    if (start === null && art === 'zahl') start = 0;
    var f = 0;
    if (art === 'erledigt') f = erledigt ? 1 : 0;
    else if (ziel !== null && stand !== null) f = ziel === start ? (stand >= ziel ? 1 : 0) : (stand - start) / (ziel - start);
    f = Math.max(0, Math.min(1, f));
    var soll = j < jahr ? 1 : j > jahr ? 0 : anteilJahr;
    var status = f >= 1 ? 'erreicht' : j < jahr ? 'verfehlt' : j > jahr ? 'geplant' : f >= soll - 0.05 ? 'im_plan' : 'hinterher';
    return { id: r.id, jahr: j, titel: r.titel, bereich: r.bereich || '', art: art, quelle: quelle, start: start, ziel: ziel, stand: stand,
      einheit: r.einheit || '', erledigt: erledigt, notiz: r.notiz || '', reihenfolge: num_(r.reihenfolge), fortschritt: f, soll: soll, status: status };
  }).sort(function (a, b) { return a.jahr - b.jahr || a.reihenfolge - b.reihenfolge; });

  return {
    heute: heute, jahr: jahr, anteilJahr: anteilJahr, jahre: jahrListe, ziele: ziele,
    quellen: Object.keys(ZIEL_QUELLEN).map(function (k) { return { id: k, name: ZIEL_QUELLEN[k].name, einheit: ZIEL_QUELLEN[k].einheit }; })
  };
}

/** Ziel anlegen oder ändern: {id?, jahr, titel, bereich, art, quelle, start, ziel, stand, einheit, erledigt, notiz} */
function api_zielSave(z) {
  ensureZiele_();
  var titel = String(z.titel || '').trim().slice(0, 120);
  if (!titel) throw new Error('Titel fehlt.');
  var jahr = Math.round(num_(z.jahr));
  if (jahr < 2000 || jahr > 2100) throw new Error('Ungültiges Jahr.');
  var art = z.art === 'erledigt' ? 'erledigt' : 'zahl';
  var quelle = art === 'zahl' && ZIEL_QUELLEN[z.quelle] ? z.quelle : '';
  var zahl = function (v) { return leer_(v) || String(v).trim() === '' ? '' : num_(v); };
  if (art === 'zahl' && zahl(z.ziel) === '') throw new Error('Zielwert fehlt.');
  var patch = {
    jahr: jahr, titel: titel, bereich: String(z.bereich || '').slice(0, 40), art: art, quelle: quelle,
    start: art === 'zahl' ? zahl(z.start) : '', ziel: art === 'zahl' ? zahl(z.ziel) : '',
    stand: art === 'zahl' && !quelle ? zahl(z.stand) : '', einheit: art === 'zahl' ? String(z.einheit || '').slice(0, 20) : '',
    erledigt: art === 'erledigt' ? istWahr_(z.erledigt) : false, notiz: String(z.notiz || '').slice(0, 300),
    geaendert_am: new Date().toISOString()
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!z.id || !updateById_('ziele', z.id, patch)) {
      var max = 0;
      readTable_('ziele').forEach(function (r) { if (num_(r.jahr) === jahr) max = Math.max(max, num_(r.reihenfolge)); });
      patch.id = 'z' + Utilities.getUuid().slice(0, 8);
      patch.reihenfolge = max + 1;
      patch.erstellt_am = patch.geaendert_am;
      appendRow_('ziele', patch);
    }
  } finally { lock.releaseLock(); }
  return api_ziele();
}

/** Nur den Stand (Zahl) oder Erledigt-Haken ändern. */
function api_zielStand(id, wert) {
  ensureZiele_();
  var r = readTable_('ziele').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Ziel nicht gefunden.');
  var patch = { geaendert_am: new Date().toISOString() };
  if (r.art === 'erledigt') patch.erledigt = !!wert;
  else if (!r.quelle) patch.stand = leer_(wert) || String(wert).trim() === '' ? '' : num_(wert);
  updateById_('ziele', id, patch);
  return api_ziele();
}

function api_zielDelete(id) {
  ensureZiele_();
  deleteById_('ziele', id);
  return api_ziele();
}

/** Ziel in ein anderes Jahr übernehmen (Stand und Haken werden zurückgesetzt). */
function api_zielKopieren(id, jahr) {
  ensureZiele_();
  var r = readTable_('ziele').filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('Ziel nicht gefunden.');
  var art = r.art === 'erledigt' ? 'erledigt' : 'zahl';
  // Für messbare, manuell gepflegte Ziele startet das neue Jahr beim letzten Stand.
  var start = art === 'zahl' && !r.quelle && !leer_(r.stand) ? r.stand : (r.quelle === 'vermoegen' ? '' : r.start);
  return api_zielSave({ jahr: jahr, titel: r.titel, bereich: r.bereich, art: art, quelle: r.quelle, start: start,
    ziel: r.ziel, stand: '', einheit: r.einheit, erledigt: false, notiz: r.notiz });
}


/**********************************************************************/
/* Abschnitt: Halbmarathon                                            */
/**********************************************************************/

/**
 * Halbmarathon-Modul: Trainingsplan aus deinen Parametern, Tracker je Einheit.
 *
 * Tabellen (werden beim ersten Aufruf angelegt):
 *   hm_parameter  schluessel, wert   (Renndatum, Zielzeit, Niveau, Lauftage …)
 *   hm_plan       id, woche, datum, typ, titel, beschreibung, soll_km, soll_min, pace, phase,
 *                 status (offen | erledigt | ausgelassen), ist_km, ist_min, gefuehl (1–5), notiz, erledigt_am
 *
 * Der Plan-Generator (hmPlanErstellen_) ist eine reine Funktion ohne Apps-Script-Abhängigkeiten,
 * damit er sich lokal testen und später auf dem NAS unverändert weiterverwenden lässt.
 * Wird der Plan mit neuen Parametern neu erstellt, bleiben erledigte und vergangene Einheiten erhalten.
 */

var HM_TABELLEN = {
  hm_parameter: ['schluessel', 'wert'],
  hm_plan: ['id', 'woche', 'datum', 'typ', 'titel', 'beschreibung', 'soll_km', 'soll_min', 'pace', 'phase',
    'status', 'ist_km', 'ist_min', 'gefuehl', 'notiz', 'erledigt_am']
};

var HM_DISTANZ = 21.0975;

var HM_PARAMETER_DEFAULT = {
  rennname: 'Halbmarathon',
  renndatum: '',
  zielzeit: '',            // h:mm:ss
  referenz_distanz: '',    // 5 | 10 | 21.1 (letzte Wettkampf- oder Testzeit)
  referenz_zeit: '',       // h:mm:ss oder mm:ss
  wochen_km: 15,           // aktueller Wochenumfang
  laengster_lauf_km: 8,    // längster Lauf der letzten 4 Wochen
  niveau: 'fortgeschritten', // einsteiger | fortgeschritten | ambitioniert
  lauftage: '2,4,7',       // ISO-Wochentage, 1 = Montag
  langer_lauf_tag: 7,
  startdatum: ''
};

/* ---------------------------------------------------------------- */
/* Reine Hilfen (ohne Apps Script)                                   */
/* ---------------------------------------------------------------- */

function hmD_(iso) { var p = String(iso).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); }
function hmIso_(d) { return d.toISOString().slice(0, 10); }
function hmPlus_(iso, tage) { var d = hmD_(iso); d.setUTCDate(d.getUTCDate() + tage); return hmIso_(d); }
function hmWd_(iso) { return ((hmD_(iso).getUTCDay() + 6) % 7) + 1; }
function hmMontag_(iso) { return hmPlus_(iso, 1 - hmWd_(iso)); }
function hmTage_(a, b) { return Math.round((hmD_(b) - hmD_(a)) / 864e5); }
function hmHalb_(x) { return Math.round(x * 2) / 2; }

/** "1:55:00", "55:00", "1:55" (h:mm) → Sekunden. */
function hmSek_(txt) {
  var t = String(txt || '').trim().replace(/[^\d:]/g, '');
  if (!t) return 0;
  var p = t.split(':').map(Number);
  if (p.some(isNaN)) return 0;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] >= 3 ? p[0] * 60 + p[1] : p[0] * 3600 + p[1] * 60; // 1:55 = 1 h 55; 25:30 = 25 min 30
  return p[0] * 60;
}

function hmZeit_(sek) {
  sek = Math.round(sek);
  var h = Math.floor(sek / 3600), m = Math.floor(sek % 3600 / 60), s = sek % 60;
  return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function hmPace_(sekProKm) { return hmZeit_(sekProKm); }

/** Riegel-Formel: Zeit über d2 aus Zeit über d1. */
function hmRiegel_(sek, d1, d2) { return sek * Math.pow(d2 / d1, 1.06); }

/** Tempobereiche in Sekunden pro Kilometer. */
function hmTempobereiche_(p) {
  var ziel = hmSek_(p.zielzeit), ref = hmSek_(p.referenz_zeit), refD = parseFloat(String(p.referenz_distanz).replace(',', '.'));
  var prognose = ref && refD ? hmRiegel_(ref, refD === 21.1 ? HM_DISTANZ : refD, HM_DISTANZ) : 0;
  // Trainingstempo kommt aus der aktuellen Form (Prognose), sonst aus der Zielzeit, sonst aus einem Richtwert je Niveau.
  var richt = { einsteiger: 2 * 3600 + 15 * 60, fortgeschritten: 3600 + 55 * 60, ambitioniert: 3600 + 35 * 60 }[p.niveau] || 7200;
  var basis = (prognose || ziel || richt) / HM_DISTANZ;
  var renn = (ziel || prognose || richt) / HM_DISTANZ;
  var r = function (a, b) { return [Math.round(basis * a), Math.round(basis * b)]; };
  return {
    basisQuelle: prognose ? 'prognose' : ziel ? 'ziel' : 'richtwert',
    zielSek: ziel, prognoseSek: Math.round(prognose),
    hm: [Math.round(renn), Math.round(renn)],
    regeneration: r(1.32, 1.42), locker: r(1.18, 1.30), lang: r(1.15, 1.25),
    schwelle: r(0.955, 0.98), intervall: r(0.89, 0.93)
  };
}

/** Verteilt die Rollen auf die Lauftage: langer Lauf, Qualität (möglichst weit auseinander), Rest locker. */
function hmTageVerteilen_(tage, langTag, qAnzahl) {
  var rollen = {}, hart = [langTag];
  rollen[langTag] = 'lang';
  var abstand = function (a, b) { var x = Math.abs(a - b); return Math.min(x, 7 - x); };
  for (var q = 0; q < qAnzahl; q++) {
    var best = null, bestWert = -1;
    tage.forEach(function (t) {
      if (rollen[t]) return;
      var min = Math.min.apply(null, hart.map(function (h) { return abstand(t, h); }));
      var vorLang = (t % 7) + 1 === langTag ? -0.5 : 0;   // Tag vor dem langen Lauf möglichst locker
      if (min + vorLang > bestWert) { bestWert = min + vorLang; best = t; }
    });
    if (best === null || bestWert < 1) break;
    rollen[best] = 'q' + (q + 1); hart.push(best);
  }
  tage.forEach(function (t) { if (!rollen[t]) rollen[t] = 'locker'; });
  return rollen;
}

/**
 * Erstellt den kompletten Plan. p = Parameter, heute = yyyy-MM-dd.
 * Rückgabe: { einheiten: [...], wochen: N, start, hinweise: [...] }
 */
function hmPlanErstellen_(p, heute) {
  var hinweise = [];
  var renn = String(p.renndatum || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(renn)) throw new Error('Renndatum fehlt.');
  if (renn <= heute) throw new Error('Das Renndatum muss in der Zukunft liegen.');
  var start = /^\d{4}-\d{2}-\d{2}$/.test(p.startdatum || '') && p.startdatum >= heute ? p.startdatum : heute;
  if (start >= renn) start = heute;

  var tage = String(p.lauftage || '').split(',').map(Number).filter(function (t) { return t >= 1 && t <= 7; });
  tage = tage.filter(function (t, i) { return tage.indexOf(t) === i; }).sort();
  if (tage.length < 3) throw new Error('Bitte mindestens 3 Lauftage wählen.');
  if (tage.length > 6) tage = tage.slice(0, 6);
  var langTag = Number(p.langer_lauf_tag) || tage[tage.length - 1];
  if (tage.indexOf(langTag) < 0) { langTag = tage[tage.length - 1]; hinweise.push('Der lange Lauf liegt auf dem letzten gewählten Lauftag.'); }

  var niveau = { einsteiger: 1, fortgeschritten: 1, ambitioniert: 1 }[p.niveau] ? p.niveau : 'fortgeschritten';
  var rennMontag = hmMontag_(renn);
  var N = hmTage_(hmMontag_(start), rennMontag) / 7 + 1;
  if (N > 20) {
    start = hmPlus_(rennMontag, -19 * 7); N = 20;
    hinweise.push('Der Plan startet 20 Wochen vor dem Rennen am ' + start.split('-').reverse().join('.') + '. Bis dahin locker 2–3 Mal pro Woche laufen.');
  }
  if (N < 6) hinweise.push('Nur ' + N + (N === 1 ? ' Woche' : ' Wochen') + ' bis zum Rennen: Der Plan ist stark verkürzt. Lauf das Rennen eher nach Gefühl als auf Zielzeit.');

  var tb = hmTempobereiche_(p);
  var mitte = function (b) { return (b[0] + b[1]) / 2; };
  var paceTxt = function (b) { return b[0] === b[1] ? hmPace_(b[0]) : hmPace_(b[0]) + '–' + hmPace_(b[1]); };

  var laeufe = tage.length;
  var qAnzahl = niveau === 'einsteiger' ? 1 : laeufe >= 5 ? 2 : laeufe === 4 && niveau === 'ambitioniert' ? 2 : 1;
  var V0 = Math.max(num0_(p.wochen_km), laeufe * 4);
  var Vp = Math.max(Math.min({ einsteiger: 35, fortgeschritten: 45, ambitioniert: 58 }[niveau], laeufe * 14), V0);
  var L0 = Math.max(num0_(p.laengster_lauf_km), 6);
  var Lp = { einsteiger: 18, fortgeschritten: 20, ambitioniert: 22 }[niveau];

  var taperWochen = N >= 10 ? 2 : N >= 4 ? 1 : 0;   // Rennwoche zählt immer als Taper
  var peak = Math.max(1, N - taperWochen);           // letzte Aufbauwoche
  var basisEnde = Math.max(1, Math.round(peak * 0.35)), aufbauEnde = Math.max(basisEnde, Math.round(peak * 0.75));
  var phaseVon = function (w) {
    if (w === N) return 'Rennwoche';
    if (w > peak) return 'Taper';
    return w <= basisEnde ? 'Basis' : w <= aufbauEnde ? 'Aufbau' : 'Spezifisch';
  };
  var phaseStart = { Basis: 1, Aufbau: basisEnde + 1, Spezifisch: aufbauEnde + 1 };

  // Umfang und langer Lauf je Woche
  var V = [], L = [], v = V0, l = L0;
  for (var w = 1; w <= N; w++) {
    var erholung = w % 4 === 0 && w < peak - 1;
    if (w <= peak) {
      if (w > 1) { v = Math.min(Vp, v * 1.07 + 1); l = Math.min(Lp, l + (l < 12 ? 1.5 : 1)); }
      V[w] = erholung ? v * 0.78 : v;
      L[w] = Math.min(erholung ? l * 0.75 : l, V[w] * 0.5);
    } else if (w < N) {
      V[w] = v * 0.72; L[w] = Math.min(Lp * 0.65, 14);
    } else {
      V[w] = v * 0.4; L[w] = 0;
    }
  }

  var einheiten = [], n = 0;
  var add = function (w, datum, typ, titel, beschreibung, km, pace) {
    if (datum < start) return;
    km = hmHalb_(km);
    n++;
    einheiten.push({ id: 'hm' + n, woche: w, datum: datum, typ: typ, titel: titel, beschreibung: beschreibung,
      soll_km: km, soll_min: Math.round(km * mitte(pace) / 60), pace: paceTxt(pace), phase: phaseVon(w) });
  };
  var EIN = 2, AUS = 2; // Ein- und Auslaufen in km

  // Qualitätseinheit je Phase und Fortschritt; liefert [typ, titel, beschreibung, km, pace]
  var qualitaet = function (w, nr) {
    var ph = phaseVon(w), k = w - phaseStart[ph];
    var pick = function (arr) { return arr[Math.max(0, Math.min(arr.length - 1, k))]; };
    if (ph === 'Basis') {
      if (nr === 1) {
        var f = pick([[6, 1], [8, 1], [6, 2], [8, 2], [5, 3]]);
        return ['fahrtspiel', 'Fahrtspiel ' + f[0] + ' × ' + f[1] + ' min', EIN + ' km einlaufen, dann ' + f[0] + ' × ' + f[1] + ' min zügig (gefühlt 10-km-Tempo) mit ' + f[1] + ' min Trabpause, ' + AUS + ' km auslaufen.',
          EIN + AUS + f[0] * f[1] * 2 * 60 / mitte(tb.locker), tb.locker];
      }
      return ['steigerungen', 'Locker + 6 Steigerungen', 'Lockerer Dauerlauf, am Ende 6 × 20 s Steigerungsläufe bis knapp unter Sprinttempo, dazwischen gehen.', 0, tb.locker];
    }
    if (ph === 'Aufbau') {
      if (nr === 1) {
        var iv = pick([[6, 400], [8, 400], [5, 800], [6, 800], [5, 1000], [4, 1200], [6, 1000]]);
        return ['intervall', 'Intervalle ' + iv[0] + ' × ' + iv[1] + ' m', EIN + ' km einlaufen, ' + iv[0] + ' × ' + iv[1] + ' m in ' + paceTxt(tb.intervall) + ' /km, Pause 2 min Traben, ' + AUS + ' km auslaufen.',
          EIN + AUS + iv[0] * iv[1] / 1000 * 1.4, tb.intervall];
      }
      var t = pick([[2, 8], [2, 10], [3, 8], [3, 10], [1, 20], [1, 25]]);
      return ['tempo', t[0] > 1 ? 'Tempo ' + t[0] + ' × ' + t[1] + ' min' : 'Tempodauerlauf ' + t[1] + ' min',
        EIN + ' km einlaufen, ' + (t[0] > 1 ? t[0] + ' × ' + t[1] + ' min an der Schwelle mit 2 min Trabpause' : t[1] + ' min durchgehend an der Schwelle') + ' (' + paceTxt(tb.schwelle) + ' /km, „angenehm hart“), ' + AUS + ' km auslaufen.',
        EIN + AUS + t[0] * t[1] * 60 / mitte(tb.schwelle) + (t[0] - 1) * 0.3, tb.schwelle];
    }
    if (ph === 'Spezifisch') {
      if (nr === 1 && qAnzahl > 1 || nr === 1 && k % 2 === 1) {
        var s = pick([[3, 2], [1, 6], [4, 2], [1, 8]]);
        return ['tempo', s[0] > 1 ? 'Schwelle ' + s[0] + ' × ' + s[1] + ' km' : 'Tempodauerlauf ' + s[1] + ' km',
          EIN + ' km einlaufen, ' + (s[0] > 1 ? s[0] + ' × ' + s[1] + ' km mit 2 min Trabpause' : s[1] + ' km durchgehend') + ' in ' + paceTxt(tb.schwelle) + ' /km, ' + AUS + ' km auslaufen.',
          EIN + AUS + s[0] * s[1] + (s[0] - 1) * 0.4, tb.schwelle];
      }
      var h = pick([[2, 3], [3, 3], [2, 5], [1, 8], [1, 10]]);
      return ['hmtempo', 'HM-Tempo ' + (h[0] > 1 ? h[0] + ' × ' + h[1] + ' km' : h[1] + ' km'),
        EIN + ' km einlaufen, ' + (h[0] > 1 ? h[0] + ' × ' + h[1] + ' km mit 3 min Trabpause' : h[1] + ' km am Stück') + ' im Renntempo ' + hmPace_(tb.hm[0]) + ' /km, ' + AUS + ' km auslaufen. Ziel: Tempo gleichmäßig halten.',
        EIN + AUS + h[0] * h[1] + (h[0] - 1) * 0.5, tb.hm];
    }
    // Taper: kurz und knackig
    return ['hmtempo', 'HM-Tempo 2 × 2 km', EIN + ' km einlaufen, 2 × 2 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km, 3 min Trabpause, ' + AUS + ' km auslaufen.', EIN + AUS + 4.5, tb.hm];
  };

  for (w = 1; w < N; w++) {
    var mo = hmPlus_(rennMontag, -(N - w) * 7);
    var ph = phaseVon(w);
    var rollen = hmTageVerteilen_(tage, langTag, ph === 'Taper' ? 1 : qAnzahl);
    var qs = {}, qKm = 0, lockerTage = [];
    tage.forEach(function (t) {
      if (rollen[t] === 'q1' || rollen[t] === 'q2') qs[t] = qualitaet(w, rollen[t] === 'q1' ? 1 : 2);
      if (qs[t] && qs[t][0] !== 'steigerungen') qKm += qs[t][3];
      else if (rollen[t] !== 'lang') lockerTage.push(t);   // Steigerungsläufe zählen als lockerer Lauf
    });
    var rest = V[w] - L[w] - qKm;
    var lockerKm = lockerTage.length ? Math.max(4, Math.min(12, rest / lockerTage.length)) : 0;
    tage.forEach(function (t) {
      var datum = hmPlus_(mo, t - 1), r = rollen[t];
      if (r === 'lang') {
        var hmEnde = ph === 'Spezifisch' && (w - phaseStart.Spezifisch) % 2 === 1 && L[w] >= 14;
        add(w, datum, 'lang', 'Langer Lauf ' + String(hmHalb_(L[w])).replace('.', ',') + ' km' + (hmEnde ? ' mit HM-Finish' : ''),
          hmEnde ? 'Ruhig in ' + paceTxt(tb.lang) + ' /km starten, die letzten 4 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km. Gel oder Getränk testen, das du im Rennen nutzen willst.'
            : 'Ruhig und gleichmäßig in ' + paceTxt(tb.lang) + ' /km. Du solltest dich dabei unterhalten können.' + (L[w] >= 15 ? ' Ab 75 min Verpflegung mitnehmen.' : ''),
          L[w], tb.lang);
      } else if (qs[t]) {
        var q = qs[t];
        add(w, datum, q[0], q[1], q[2], q[0] === 'steigerungen' ? lockerKm : q[3], q[4]);
      } else {
        add(w, datum, 'locker', 'Lockerer Dauerlauf', 'Entspannt in ' + paceTxt(tb.locker) + ' /km, Puls niedrig halten. Lieber zu langsam als zu schnell.', lockerKm, tb.locker);
      }
    });
  }

  // Rennwoche: kurze Aktivierung, dann das Rennen
  var rw = hmPlus_(rennMontag, 0), vorTag = hmPlus_(renn, -1), erster = true;
  tage.forEach(function (t) {
    var datum = hmPlus_(rw, t - 1);
    if (datum >= renn) return;
    if (datum === vorTag) add(N, datum, 'regeneration', 'Lockeres Auslaufen (optional)', '15–20 min ganz locker, 3 kurze Steigerungen. Startnummer, Schuhe und Verpflegung bereitlegen.', 3, tb.regeneration);
    else if (erster && hmTage_(datum, renn) >= 3) { erster = false; add(N, datum, 'hmtempo', 'Aktivierung 3 × 1 km HM-Tempo', EIN + ' km einlaufen, 3 × 1 km im Renntempo ' + hmPace_(tb.hm[0]) + ' /km mit 2 min Trabpause, auslaufen.', EIN + AUS + 3.4, tb.hm); }
    else add(N, datum, 'steigerungen', 'Locker + 4 Steigerungen', 'Kurz und locker, 4 × 20 s Steigerungen. Beine frisch halten.', 5, tb.locker);
  });
  var rennPace = tb.zielSek ? tb.hm : tb.prognoseSek ? [tb.prognoseSek / HM_DISTANZ, tb.prognoseSek / HM_DISTANZ] : tb.hm;
  add(N, renn, 'rennen', p.rennname || 'Halbmarathon', 'Renntag! Die ersten 3 km bewusst etwas langsamer als ' + hmPace_(rennPace[0]) + ' /km, ab km 15 zulegen, wenn es sich gut anfühlt.' + (tb.zielSek ? ' Zielzeit ' + hmZeit_(tb.zielSek) + '.' : ''), HM_DISTANZ, rennPace);

  einheiten.forEach(function (e) { if (e.typ === 'rennen') e.soll_km = 21.1; });
  return { einheiten: einheiten, wochen: N, start: start, hinweise: hinweise, tempobereiche: tb };
}

function num0_(v) { var x = parseFloat(String(v === undefined || v === null ? '' : v).replace(',', '.')); return isNaN(x) ? 0 : x; }

/* ---------------------------------------------------------------- */
/* Datenzugriff                                                      */
/* ---------------------------------------------------------------- */

function ensureHm_() {
  Object.keys(HM_TABELLEN).forEach(function (t) { ensureSheet_(t, HM_TABELLEN[t]); });
}

function hmParameter_() {
  var p = JSON.parse(JSON.stringify(HM_PARAMETER_DEFAULT)), gesetzt = false;
  if (hasTable_('hm_parameter')) readTable_('hm_parameter').forEach(function (r) { if (r.schluessel in p) { p[r.schluessel] = r.wert; gesetzt = true; } });
  p.renndatum = String(p.renndatum || ''); p.startdatum = String(p.startdatum || '');
  p.lauftage = String(p.lauftage); p.zielzeit = String(p.zielzeit || ''); p.referenz_zeit = String(p.referenz_zeit || '');
  p._gesetzt = gesetzt && !!p.renndatum;
  return p;
}

function hmPlanZeilen_() {
  return readTable_('hm_plan').map(function (r) {
    return { id: String(r.id), woche: num_(r.woche), datum: String(r.datum), typ: String(r.typ), titel: String(r.titel), beschreibung: String(r.beschreibung),
      soll_km: num_(r.soll_km), soll_min: num_(r.soll_min), pace: String(r.pace), phase: String(r.phase), status: String(r.status || 'offen'),
      ist_km: r.ist_km === '' ? null : num_(r.ist_km), ist_min: r.ist_min === '' ? null : num_(r.ist_min),
      gefuehl: r.gefuehl === '' ? null : num_(r.gefuehl), notiz: String(r.notiz || '') };
  }).sort(function (a, b) { return a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0; });
}

/* ---------------------------------------------------------------- */
/* Lesende API                                                       */
/* ---------------------------------------------------------------- */

function api_halbmarathon() {
  ensureHm_();
  var p = hmParameter_(), heute = heute_();
  var plan = hmPlanZeilen_();
  var tb = hmTempobereiche_(p);
  var res = { parameter: p, heute: heute, plan: plan, tempobereiche: tb, wochen: [], kennzahlen: null };
  if (!plan.length) return res;

  var proWoche = {};
  plan.forEach(function (e) {
    var w = proWoche[e.woche] = proWoche[e.woche] || { woche: e.woche, start: hmMontag_(e.datum), phase: e.phase, soll_km: 0, ist_km: 0, lang_km: 0, einheiten: 0, erledigt: 0 };
    if (e.typ !== 'extra') { w.soll_km += e.soll_km; w.einheiten++; }
    if (e.typ === 'lang') w.lang_km = e.soll_km;
    if (e.status === 'erledigt') { w.ist_km += e.ist_km === null ? e.soll_km : e.ist_km; if (e.typ !== 'extra') w.erledigt++; }
  });
  res.wochen = Object.keys(proWoche).map(function (k) { var w = proWoche[k]; w.soll_km = Math.round(w.soll_km * 10) / 10; w.ist_km = Math.round(w.ist_km * 10) / 10; return w; })
    .sort(function (a, b) { return a.woche - b.woche; });

  var vergangen = plan.filter(function (e) { return e.typ !== 'extra' && e.datum < heute; });
  var erledigt = vergangen.filter(function (e) { return e.status === 'erledigt'; }).length;
  var mo = hmMontag_(heute), aktuell = res.wochen.filter(function (w) { return w.start === mo; })[0] || null;
  var gesamtKm = plan.reduce(function (s, e) { return s + (e.status === 'erledigt' ? (e.ist_km === null ? e.soll_km : e.ist_km) : 0); }, 0);
  var naechste = plan.filter(function (e) { return e.typ !== 'extra' && e.datum >= heute && e.status === 'offen'; })[0] || null;
  res.kennzahlen = {
    tageBisRennen: p.renndatum ? hmTage_(heute, p.renndatum) : null,
    wocheAktuell: aktuell ? aktuell.woche : (heute < plan[0].datum ? 0 : res.wochen.length),
    wochenGesamt: res.wochen.length,
    phase: aktuell ? aktuell.phase : (heute < plan[0].datum ? 'Start ' + plan[0].datum.split('-').reverse().join('.') : 'Geschafft'),
    wocheSoll: aktuell ? aktuell.soll_km : 0, wocheIst: aktuell ? aktuell.ist_km : 0,
    quote: vergangen.length ? erledigt / vergangen.length : null, vergangen: vergangen.length, erledigtVergangen: erledigt,
    gesamtKm: Math.round(gesamtKm * 10) / 10,
    naechste: naechste ? naechste.id : null
  };
  return res;
}

/* ---------------------------------------------------------------- */
/* Schreibende API                                                   */
/* ---------------------------------------------------------------- */

/** Parameter speichern und Plan (neu) erstellen. Erledigte und vergangene Einheiten bleiben erhalten. */
function api_hmSaveParameter(werte) {
  ensureHm_();
  var p = hmParameter_();
  Object.keys(HM_PARAMETER_DEFAULT).forEach(function (k) { if (werte && werte[k] !== undefined) p[k] = String(werte[k]).slice(0, 100); });
  var heute = heute_();
  var neu = hmPlanErstellen_(p, heute);   // wirft bei ungültigen Parametern, bevor etwas gespeichert wird

  var lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    var shP = db_().getSheetByName('hm_parameter');
    shP.clearContents();
    var rows = [['schluessel', 'wert']].concat(Object.keys(HM_PARAMETER_DEFAULT).map(function (k) { return [k, "'" + p[k]]; }));
    shP.getRange(1, 1, rows.length, 2).setValues(rows);

    var alt = hmPlanZeilen_();
    var behalten = alt.filter(function (e) { return e.status !== 'offen' || e.datum < heute; });
    var belegt = {}; behalten.forEach(function (e) { if (e.typ !== 'extra') belegt[e.datum] = true; });
    var stempel = Utilities.getUuid().slice(0, 6);
    var zeilen = behalten.map(function (e) { return e; }).concat(neu.einheiten.filter(function (e) { return e.datum >= heute && !belegt[e.datum]; })
      .map(function (e) { e.id = e.id + '-' + stempel; e.status = 'offen'; return e; }));
    var header = HM_TABELLEN.hm_plan;
    var werteTab = zeilen.map(function (e) {
      return header.map(function (h) { var v = e[h]; return v === null || v === undefined ? '' : h === 'pace' ? "'" + v : v; });
    });
    writeTable_('hm_plan', header, werteTab);
  } finally { lock.releaseLock(); }
  var res = api_halbmarathon();
  res.planHinweise = neu.hinweise;
  return res;
}

/** Einheit eintragen: {id, status: erledigt|ausgelassen, ist_km, ist_min, gefuehl, notiz} */
function api_hmLog(x) {
  ensureHm_();
  var status = x.status === 'ausgelassen' ? 'ausgelassen' : 'erledigt';
  var patch = { status: status, erledigt_am: new Date().toISOString(),
    ist_km: status === 'erledigt' && x.ist_km !== '' && x.ist_km !== null && x.ist_km !== undefined ? Math.max(0, num_(x.ist_km)) : '',
    ist_min: status === 'erledigt' && x.ist_min ? Math.max(0, num_(x.ist_min)) : '',
    gefuehl: x.gefuehl ? Math.max(1, Math.min(5, Math.round(num_(x.gefuehl)))) : '',
    notiz: String(x.notiz || '').slice(0, 200) };
  if (!updateById_('hm_plan', x.id, patch)) throw new Error('Einheit nicht gefunden.');
  return api_halbmarathon();
}

function api_hmReset(id) {
  updateById_('hm_plan', id, { status: 'offen', ist_km: '', ist_min: '', gefuehl: '', notiz: '', erledigt_am: '' });
  return api_halbmarathon();
}

/** Zusätzlicher Lauf außerhalb des Plans: {datum, km, min, notiz} */
function api_hmExtra(x) {
  ensureHm_();
  var datum = /^\d{4}-\d{2}-\d{2}$/.test(x.datum || '') ? x.datum : heute_();
  var km = Math.max(0, num_(x.km));
  if (!km) throw new Error('Kilometer fehlen.');
  var plan = hmPlanZeilen_(), w = 0;
  plan.forEach(function (e) { if (hmMontag_(e.datum) === hmMontag_(datum)) w = e.woche; });
  appendRow_('hm_plan', { id: 'x' + Utilities.getUuid().slice(0, 8), woche: w, datum: datum, typ: 'extra', titel: 'Zusätzlicher Lauf', beschreibung: '',
    soll_km: 0, soll_min: 0, pace: '', phase: '', status: 'erledigt', ist_km: km, ist_min: num_(x.min) || '', gefuehl: '', notiz: String(x.notiz || '').slice(0, 200), erledigt_am: new Date().toISOString() });
  return api_halbmarathon();
}

function api_hmDeleteExtra(id) {
  var e = hmPlanZeilen_().filter(function (r) { return r.id === id; })[0];
  if (e && e.typ === 'extra') deleteById_('hm_plan', id);
  return api_halbmarathon();
}

/* ---------------------------------------------------------------- */
/* Hinweis-Regel                                                     */
/* ---------------------------------------------------------------- */

function hmHinweise_(e) {
  if (!hasTable_('hm_plan')) return [];
  var heute = heute_(), gestern = hmPlus_(heute, -1), out = [];
  var plan = hmPlanZeilen_().filter(function (x) { return x.typ !== 'extra'; });
  plan.forEach(function (x) {
    if (x.status !== 'offen') return;
    if (x.datum === heute) out.push({ id: 'hm-heute-' + x.id, bereich: 'Halbmarathon', stufe: 'info', titel: (x.typ === 'rennen' ? 'Renntag: ' : 'Heute laufen: ') + x.titel,
      text: String(x.soll_km).replace('.', ',') + ' km, ca. ' + x.soll_min + ' min' + (x.pace ? ' · ' + x.pace + ' /km' : '') + '.', faellig: heute, link: '#halbmarathon' });
    if (x.datum === gestern) out.push({ id: 'hm-gestern-' + x.id, bereich: 'Halbmarathon', stufe: 'info', titel: 'Gestern geplant: ' + x.titel,
      text: 'Trag ein, ob du gelaufen bist, damit der Tracker stimmt.', faellig: gestern, link: '#halbmarathon' });
  });
  var rennen = plan.filter(function (x) { return x.typ === 'rennen'; })[0];
  if (rennen) {
    var t = hmTage_(heute, rennen.datum);
    if (t > 0 && t <= 7) out.push({ id: 'hm-rennen', bereich: 'Halbmarathon', stufe: 'warnung', titel: 'Noch ' + t + (t === 1 ? ' Tag' : ' Tage') + ' bis ' + rennen.titel,
      text: 'Viel schlafen, normal essen, keine neuen Schuhe. Startunterlagen und Anreise checken.', faellig: rennen.datum, link: '#halbmarathon' });
  }
  return out;
}


/**********************************************************************/
/* Abschnitt: Widget                                                  */
/**********************************************************************/

/**
 * iOS-Widget: Kennzahlen-Export.
 *
 * Das Widget (Claude-App, iPhone) liest NUR das kleine Google-Dokument WIDGET_DATEI
 * im Dashboard-Ordner über den Google-Drive-Connector. Inhalt: eine Zeile JSON.
 * (Ein Google-Dokument, weil der Connector Text aus Docs zuverlässig liefert.) Es gibt keinen öffentlichen
 * Endpunkt und kein Passwort im Widget. exportWidgetKpis() läuft stündlich
 * (Trigger aus setupTrigger) und nach dem täglichen Hinweis-Lauf.
 *
 * Jeder Abschnitt ist einzeln abgesichert: fällt ein Modul aus, bleibt der Rest.
 * Format-Version steht in "v". Neue Felder nur ergänzen, nie umbenennen.
 */

var WIDGET_DATEI = 'Lebens-Dashboard Widget';

// Texte ohne Anführungszeichen und Backslashes: das Dokument wird als Markdown gelesen.
function widgetText_(t) { return String(t).replace(/["\\\n\r]/g, ' ').slice(0, 80); }

function widgetKpis_() {
  var out = { v: 1, stand: new Date().toISOString(), monat: Utilities.formatDate(new Date(), CONFIG.zeitzone, 'yyyy-MM') };
  var teil = function (name, fn) { try { out[name] = fn(); } catch (e) { console.warn('Widget ' + name + ': ' + e); out[name] = null; } };

  var fin = null;
  try { fin = api_financeDashboard(); } catch (e) { console.warn('Widget Finanzen: ' + e); }

  teil('vermoegen', function () {
    var v = fin.vermoegen, reihe = v.reihe.slice(-12), last = reihe[reihe.length - 1];
    if (!last) return null;
    return { gesamt: Math.round(last.gesamt), monat: last.monat, ziel: v.prognose ? v.prognose.ziel : 100000,
      zielMonat: v.prognose ? v.prognose.monat : null, reihe: reihe.map(function (r) { return Math.round(r.gesamt); }) };
  });

  teil('cashflow', function () {
    var p = fin.plan, budgetSoll = p.budgets.reduce(function (s, b) { return s + b.betrag; }, 0);
    return { ueberschussPlan: Math.round(p.ueberschuss), ueberschussIst: Math.round(fin.ist.ueberschuss),
      sparquote: Math.round(p.sparquote * 1000) / 1000, budget: Math.round(budgetSoll), ausgegeben: Math.round(fin.ist.variabel),
      buchungen: fin.ist.anzahl };
  });

  teil('depot', function () {
    var d = fin.depot;
    return d ? { dividendenJahr: Math.round(d.dividendenJahr * 100) / 100, positionen: d.positionen.length } : null;
  });

  teil('training', function () {
    if (typeof api_sport !== 'function') return null;
    var s = api_sport(), heute = s.heute, wd = ((new Date(heute + 'T12:00:00').getDay() + 6) % 7) + 1;
    var offen = s.einheiten.filter(function (x) { return x.zuletzt !== heute; });
    var next = (offen.length ? offen : s.einheiten).slice().sort(function (a, b) {
      return ((a.wochentag - wd + 7) % 7) - ((b.wochentag - wd + 7) % 7);
    })[0];
    return { naechste: next ? widgetText_(next.name) : null, wochentag: next ? next.wochentag : null,
      heute: !!next && next.wochentag === wd && next.zuletzt !== heute,
      woche: s.woche.absolviert, ziel: s.woche.ziel, serie: s.serie };
  });

  teil('hinweise', function () {
    var h = hinweise_();
    return { anzahl: h.length, dringend: h.filter(function (x) { return x.stufe === 'dringend'; }).length,
      top: h.slice(0, 6).map(function (x) { return { titel: widgetText_(x.titel), stufe: x.stufe, bereich: widgetText_(x.bereich || '') }; }) };
  });

  return out;
}

/** Schreibt die Kennzahlen als JSON-Zeile in das Widget-Dokument (legt es bei Bedarf an). */
function exportWidgetKpis() {
  var json = JSON.stringify(widgetKpis_());
  var folder = DriveApp.getFolderById(CONFIG.folders.root);
  var it = folder.getFilesByType(MimeType.GOOGLE_DOCS), doc = null;
  while (it.hasNext()) { var f = it.next(); if (f.getName() === WIDGET_DATEI) { doc = DocumentApp.openById(f.getId()); break; } }
  if (!doc) {
    doc = DocumentApp.create(WIDGET_DATEI);
    DriveApp.getFileById(doc.getId()).moveTo(folder);
  }
  doc.getBody().setText(json);
  doc.saveAndClose();
  return json.length;
}

/** Legt den stündlichen Export-Trigger an (wird von setupTrigger aufgerufen). */
function setupWidgetTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'exportWidgetKpis') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('exportWidgetKpis').timeBased().everyHours(1).create();
}

/** Einmalig beim App-Start: Trigger anlegen und ersten Export schreiben, falls noch nicht geschehen. */
function widgetEinrichten_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('widget_v') === '1') return;
  setupWidgetTrigger();
  exportWidgetKpis();
  props.setProperty('widget_v', '1');
}


/**********************************************************************/
/* Abschnitt: Monatsabschluss                                         */
/**********************************************************************/

/**
 * Monatsabschluss: Fragebogen am Monatsende, damit das Dashboard aktuell bleibt.
 *
 * Ablauf: Ab 3 Tagen vor Monatsende erscheint der Abschluss in der Glocke. Der Fragebogen
 * erfasst Kontostände und Depotwert (→ vermoegen_snapshots), tatsächliche Einnahmen,
 * Budget-Check über den N26-Notgroschen (Überzug → buchungen), geänderte Fixkosten (→ vertraege), Miete, Körpergewicht
 * und einen kurzen Rückblick.
 * Ein abgeschlossener Monat kann erneut geöffnet und geändert werden; die Buchungen aus dem
 * vorherigen Abschluss werden dabei ersetzt, nicht verdoppelt.
 *
 * Tabelle:
 *   monatsabschluss  monat, status (entwurf|abgeschlossen), abgeschlossen_am, vermoegen, einnahmen,
 *                    ausgaben, ueberschuss, sparquote, daten (JSON mit allen Antworten)
 */

var MA_SPALTEN = ['monat', 'status', 'abgeschlossen_am', 'vermoegen', 'einnahmen', 'ausgaben', 'ueberschuss', 'sparquote', 'daten'];
var MA_VORLAUF_TAGE = 3;      // so viele Tage vor Monatsende erscheint der Hinweis
var MA_NACHLAUF_TAGE = 10;    // bis zu diesem Tag im Folgemonat wird an einen offenen Vormonat erinnert
var MA_UEBER_KAT = 'Über Budget (ohne Zuordnung)';
var MA_KONTEN = ['giro', 'tagesgeld', 'tr_cash', 'bargeld', 'aktien', 'etfs', 'krypto', 'sonstiges', 'schulden'];

function ensureMonatsabschluss_() { return ensureSheet_('monatsabschluss', MA_SPALTEN); }

function maMonat_(d) { return Utilities.formatDate(d || new Date(), CONFIG.zeitzone, 'yyyy-MM'); }
function maVormonat_(m) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1; if (mo < 1) { y--; mo = 12; } return y + '-' + ('0' + mo).slice(-2); }
function maLetzterTag_(m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); }
function maLabel_(m) {
  return ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
}
function maBuchungsdatum_(m) {
  var h = heute_();
  return h.slice(0, 7) === m ? h : m + '-' + ('0' + maLetzterTag_(m)).slice(-2);
}

/** Alle Abschlüsse als {monat: zeile}, daten bereits geparst. */
function maEintraege_() {
  var out = {};
  if (!hasTable_('monatsabschluss')) return out;
  readTable_('monatsabschluss').forEach(function (r) {
    var m = String(r.monat).slice(0, 7);
    var daten = {};
    try { daten = r.daten ? JSON.parse(r.daten) : {}; } catch (e) { daten = {}; }
    out[m] = { monat: m, status: String(r.status || 'entwurf'), abgeschlossen_am: r.abgeschlossen_am ? String(r.abgeschlossen_am).slice(0, 10) : '',
      vermoegen: num_(r.vermoegen), einnahmen: num_(r.einnahmen), ausgaben: num_(r.ausgaben), ueberschuss: num_(r.ueberschuss), sparquote: num_(r.sparquote), daten: daten };
  });
  return out;
}

/** Welcher Monat steht an? faellig = Hinweis zeigen. */
function maFaellig_(eintraege) {
  var h = heute_(), tag = +h.slice(8, 10), m = h.slice(0, 7), vm = maVormonat_(m);
  var fertig = function (x) { return eintraege[x] && eintraege[x].status === 'abgeschlossen'; };
  if (tag >= maLetzterTag_(m) - MA_VORLAUF_TAGE + 1 && !fertig(m)) {
    return { monat: m, faellig: true, stufe: tag === maLetzterTag_(m) ? 'warnung' : 'info', tageBisEnde: maLetzterTag_(m) - tag };
  }
  if (tag <= MA_NACHLAUF_TAGE && !fertig(vm)) {
    return { monat: vm, faellig: true, stufe: tag > 5 ? 'dringend' : 'warnung', ueberfaellig: true };
  }
  return { monat: m, faellig: false };
}

/** Kurzer Status für Dashboard-Karte und Glocke. */
function api_monatsabschlussStatus() {
  var e = maEintraege_(), f = maFaellig_(e);
  var verlauf = Object.keys(e).sort().reverse().filter(function (m) { return e[m].status === 'abgeschlossen'; }).slice(0, 12)
    .map(function (m) { var x = e[m], b = (x.daten || {}).budget || {}; return { monat: m, label: maLabel_(m), am: x.abgeschlossen_am, vermoegen: x.vermoegen, ueberschuss: x.ueberschuss, sparquote: x.sparquote,
      imBudget: b.erfasst ? !!b.imBudget : null, ueberzug: b.erfasst ? num_(b.ueberzug) : 0 }; });
  var vorschlag = f.monat;
  var h = heute_(), ab = h.slice(0, 8) + ('0' + (maLetzterTag_(h.slice(0, 7)) - MA_VORLAUF_TAGE + 1)).slice(-2);
  return { vorschlag: vorschlag, vorschlagLabel: maLabel_(vorschlag), faellig: f.faellig, stufe: f.stufe || null, ab: ab,
    entwurf: e[vorschlag] && e[vorschlag].status === 'entwurf', verlauf: verlauf, heute: heute_() };
}

/** Alles, was der Fragebogen für einen Monat braucht (Vorbelegung aus Vormonat und Daten). */
function api_monatsabschluss(monat) {
  monat = /^\d{4}-\d{2}$/.test(monat || '') ? monat : maMonat_();
  var e = maEintraege_(), eintrag = e[monat] || null;
  var fin = api_financeDashboard(monat);

  // Vormonat: letzter Abschluss oder Snapshot vor diesem Monat
  var vorAbschluss = Object.keys(e).sort().filter(function (m) { return m < monat && e[m].status === 'abgeschlossen'; }).pop();
  var snaps = readTable_('vermoegen_snapshots').map(function (r) {
    return { monat: String(r.monat).slice(0, 7), gesamt: num_(r.gesamt), bargeld: num_(r.bargeld), aktien: num_(r.aktien), etfs: num_(r.etfs), bank: num_(r.bank) };
  }).filter(function (r) { return r.monat < monat; }).sort(function (a, b) { return a.monat < b.monat ? -1 : 1; });
  var snap = snaps.length ? snaps[snaps.length - 1] : null;
  var vorher = null;
  if (vorAbschluss && (!snap || vorAbschluss >= snap.monat)) {
    var d = e[vorAbschluss].daten || {};
    vorher = { monat: vorAbschluss, quelle: 'abschluss', konten: d.konten || {}, investiert: d.einnahmen ? num_(d.einnahmen.investiert) : 0,
      ausblick: d.ausblick || null, gehalt: d.einnahmen ? num_(d.einnahmen.gehalt) : null };
  } else if (snap) {
    vorher = { monat: snap.monat, quelle: 'snapshot', konten: { giro: snap.bank, bargeld: snap.bargeld, aktien: snap.aktien, etfs: snap.etfs }, investiert: 0, ausblick: null, gehalt: null };
  }
  if (vorher) {
    var k = vorher.konten;
    vorher.liquide = num_(k.giro) + num_(k.tagesgeld) + num_(k.tr_cash) + num_(k.bargeld);
    vorher.gesamt = vorher.quelle === 'snapshot' ? snap.gesamt : MA_KONTEN.filter(function (x) { return x !== 'schulden'; }).reduce(function (s, x) { return s + num_(k[x]); }, 0);
  }

  var kat = fin.kategorien || [];
  var immobilien = [];
  if (hasTable_('immobilien')) {
    immobilien = readTable_('immobilien').filter(function (r) { return String(r.status) === 'bestand'; })
      .map(function (r) { return { id: String(r.id), name: String(r.name || r.kuerzel), kaltmiete: num_(r.kaltmiete), umlage: num_(r.umlagefaehig_miete) }; });
  }
  var trainings = null;
  if (hasTable_('training_log')) {
    var s = {};
    readTable_('training_log').forEach(function (l) { if (String(l.datum).slice(0, 7) === monat) s[l.datum + '|' + l.einheit_id] = 1; });
    trainings = Object.keys(s).length;
  }
  var depot = null;
  try { var dp = depotSummary_(); if (dp) depot = { einstand: dp.einstand, guthaben: dp.guthaben, letzterImport: dp.letzterImport ? String(dp.letzterImport).slice(0, 10) : null }; } catch (err) {}
  var einst = einstellungen_();

  return {
    monat: monat, label: maLabel_(monat), heute: heute_(), buchungsdatum: maBuchungsdatum_(monat),
    eintrag: eintrag,
    vorher: vorher,
    finanzen: {
      einnahmenPlan: fin.plan.einnahmen.filter(function (x) { return String(x.name).indexOf('Ø') !== 0; }),
      einnahmenSoll: fin.plan.einnahmenSumme, fixkosten: fin.plan.fixkosten, variabelSoll: fin.plan.ausgabenSumme - fin.plan.fixkosten,
      budgetStatus: fin.budgetStatus, ist: fin.ist, buchungen: fin.buchungen.length,
      budgets: fin.plan.budgets, variabelBudget: fin.plan.budgets.reduce(function (s, b) { return s + b.betrag; }, 0)
    },
    kategorien: kat.filter(function (x) { return x.typ === 'Ausgabe'; }).map(function (x) { return String(x.name); }),
    einnahmeKategorie: (kat.filter(function (x) { return x.typ === 'Einnahme'; })[0] || { name: 'Sonstiges' }).name,
    vertraege: fin.vertraege.gruppen.reduce(function (a, g) {
      return a.concat(g.vertraege.map(function (v) { return { id: v.id, name: v.name, gruppe: g.name, monatlich: v.monatlich, intervall: v.intervall }; }));
    }, []),
    immobilien: immobilien,
    trainings: trainings,
    depot: depot,
    koerpergewicht: einst.koerpergewicht_kg === '' ? null : num_(einst.koerpergewicht_kg)
  };
}

/**
 * Speichert den Fragebogen. status 'entwurf' merkt sich nur die Antworten,
 * 'abgeschlossen' schreibt zusätzlich Snapshot, Buchungen, Vertragsbeträge und Körpergewicht.
 */
function api_monatsabschlussSave(p) {
  p = p || {};
  var monat = String(p.monat || '');
  if (!/^\d{4}-\d{2}$/.test(monat)) throw new Error('Ungültiger Monat.');
  if (monat > maMonat_()) throw new Error('Ein Monat in der Zukunft kann nicht abgeschlossen werden.');
  var status = p.status === 'abgeschlossen' ? 'abgeschlossen' : 'entwurf';
  var daten = maBereinigen_(p);

  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    ensureMonatsabschluss_();
    var alt = maEintraege_()[monat];
    // Buchungen eines früheren Abschlusses dieses Monats zurücknehmen, damit nichts doppelt zählt
    var altIds = alt && alt.daten && alt.daten._buchungen ? alt.daten._buchungen : [];
    var zeile = { monat: "'" + monat, status: status, daten: '' };

    if (status === 'abgeschlossen') {
      altIds.forEach(function (id) { deleteById_('buchungen', id); });
      daten._buchungen = maBuchen_(monat, daten);
      maSnapshot_(monat, daten.konten);
      daten.vertraege.forEach(function (v) { updateById_('vertraege', v.id, { betrag_monatlich: v.betrag_monatlich }); });
      if (daten.bereiche.gewicht > 0) api_saveEinstellungen({ koerpergewicht_kg: daten.bereiche.gewicht });
      var fin = api_financeDashboard(monat);
      var einnahmen = fin.plan.einnahmenSumme + fin.ist.einnahmenExtra, ausgaben = fin.plan.fixkosten + fin.ist.variabel;
      zeile.abgeschlossen_am = "'" + heute_();
      zeile.vermoegen = maGesamt_(daten.konten);
      zeile.einnahmen = round2_(einnahmen);
      zeile.ausgaben = round2_(ausgaben);
      zeile.ueberschuss = round2_(einnahmen - ausgaben);
      zeile.sparquote = einnahmen ? round4_((einnahmen - ausgaben) / einnahmen) : 0;
    } else {
      daten._buchungen = altIds;   // Entwurf ändert nichts an bereits gebuchten Werten
      if (alt && alt.status === 'abgeschlossen') { zeile.status = 'abgeschlossen'; zeile.abgeschlossen_am = "'" + alt.abgeschlossen_am; }
    }
    zeile.daten = JSON.stringify(daten);
    if (!updateById_('monatsabschluss', monat, zeile)) appendRow_('monatsabschluss', zeile);
  } finally { lock.releaseLock(); }
  return { status: api_monatsabschlussStatus(), fragebogen: api_monatsabschluss(monat) };
}

/** Nimmt nur bekannte Felder, mit Grenzen. */
function maBereinigen_(p) {
  var txt = function (v, n) { return String(v || '').slice(0, n || 200); };
  var konten = {};
  MA_KONTEN.forEach(function (k) { var v = p.konten ? p.konten[k] : ''; konten[k] = v === '' || v === null || v === undefined ? '' : round2_(num_(v)); });
  var ein = p.einnahmen || {}, ber = p.bereiche || {}, rb = p.rueckblick || {}, ab = p.ausblick || {};
  var liste = function (arr, max) {
    return (arr || []).slice(0, max || 20).map(function (x) { return { betrag: round2_(num_(x.betrag)), kategorie: txt(x.kategorie, 60), notiz: txt(x.notiz, 120) }; })
      .filter(function (x) { return x.betrag > 0; });
  };
  var bu = p.budget || {}, aufteilung = {};
  Object.keys(bu.aufteilung || {}).slice(0, 20).forEach(function (kat) { var v = round2_(num_(bu.aufteilung[kat])); if (v > 0) aufteilung[txt(kat, 60)] = v; });
  var bStart = bu.start === '' || bu.start === null || bu.start === undefined ? '' : round2_(num_(bu.start));
  var bEnde = konten.tagesgeld;
  var einzahlung = round2_(Math.max(0, num_(bu.einzahlung))), sonder = round2_(Math.max(0, num_(bu.sonder)));
  var erfasst = bStart !== '' && bEnde !== '';
  var ueberzug = erfasst ? round2_(Math.max(0, bStart + einzahlung - sonder - bEnde)) : 0;
  var budget = { erfasst: erfasst, start: bStart, ende: bEnde, einzahlung: einzahlung, sonder: sonder, sonderNotiz: txt(bu.sonderNotiz, 120),
    ueberzug: ueberzug, imBudget: erfasst ? ueberzug < 1 : null, aufteilung: aufteilung };
  var miete = {};
  Object.keys(ber.miete || {}).slice(0, 20).forEach(function (id) { miete[txt(id, 40)] = ber.miete[id] === true; });
  return {
    konten: konten,
    einnahmen: { gehalt: ein.gehalt === '' || ein.gehalt === undefined ? '' : round2_(num_(ein.gehalt)), plan: round2_(num_(ein.plan)),
      sonder: liste(ein.sonder, 10), investiert: round2_(num_(ein.investiert)) },
    budget: budget,
    vertraege: (p.vertraege || []).slice(0, 100).filter(function (v) { return v && v.id; })
      .map(function (v) { return { id: txt(v.id, 40), name: txt(v.name, 80), betrag_monatlich: round2_(num_(v.betrag_monatlich)) }; }),
    vertraegeNotiz: txt(p.vertraegeNotiz, 300),
    bereiche: { sparplan: ber.sparplan === true, trExport: ber.trExport === true, miete: miete,
      immoKosten: round2_(num_(ber.immoKosten)), immoNotiz: txt(ber.immoNotiz, 200),
      gewicht: round2_(num_(ber.gewicht)), belege: ber.belege === true, termine: txt(ber.termine, 300) },
    rueckblick: { zufriedenheit: Math.max(0, Math.min(5, Math.round(num_(rb.zufriedenheit)))), gut: txt(rb.gut, 500), besser: txt(rb.besser, 500) },
    ausblick: { betrag: round2_(num_(ab.betrag)), notiz: txt(ab.notiz, 300) }
  };
}

function maGesamt_(k) {
  return round2_(MA_KONTEN.filter(function (x) { return x !== 'schulden'; }).reduce(function (s, x) { return s + num_(k[x]); }, 0));
}

/** Legt die Buchungen aus dem Fragebogen an und gibt ihre IDs zurück. */
function maBuchen_(monat, d) {
  var datum = maBuchungsdatum_(monat), ids = [], kat = readTable_('kategorien');
  var einnahmeKat = (kat.filter(function (x) { return x.typ === 'Einnahme'; })[0] || { name: 'Sonstiges' }).name;
  var neu = function (typ, betrag, kategorie, notiz) {
    if (!betrag) return;
    var id = Utilities.getUuid();
    appendRow_('buchungen', { id: id, datum: datum, typ: typ, betrag: round2_(betrag), kategorie: String(kategorie || 'Sonstiges').slice(0, 60),
      notiz: ('Monatsabschluss: ' + (notiz || '')).slice(0, 200), erstellt_am: new Date().toISOString() });
    ids.push(id);
  };
  var e = d.einnahmen;
  if (e.gehalt !== '' && e.plan && Math.abs(e.gehalt - e.plan) >= 0.01) neu('Einnahme', e.gehalt - e.plan, einnahmeKat, 'Abweichung Einnahmen vom Plan');
  e.sonder.forEach(function (x) { neu('Einnahme', x.betrag, einnahmeKat, x.notiz || 'Sonderzahlung'); });
  var b = d.budget || {};
  if (b.erfasst && b.ueberzug > 0) {
    var rest = b.ueberzug;
    Object.keys(b.aufteilung || {}).forEach(function (k) {
      var v = Math.min(rest, b.aufteilung[k]);
      if (v > 0) { neu('Ausgabe', v, k, 'Über Budget, aus dem N26-Notgroschen'); rest = round2_(rest - v); }
    });
    if (rest > 0) neu('Ausgabe', rest, MA_UEBER_KAT, 'Über Budget, aus dem N26-Notgroschen');
  }
  if (b.sonder > 0) neu('Ausgabe', b.sonder, maKat_(kat, ['Sonstiges']), 'Aus dem Notgroschen: ' + (b.sonderNotiz || 'außerplanmäßig'));
  if (d.bereiche.immoKosten > 0) neu('Ausgabe', d.bereiche.immoKosten, maKat_(kat, ['Wohnen', 'Immobilien', 'Haus']), d.bereiche.immoNotiz || 'Immobilie');
  return ids;
}

function maKat_(kat, wunsch) {
  for (var i = 0; i < wunsch.length; i++) {
    var t = kat.filter(function (x) { return x.typ === 'Ausgabe' && String(x.name).toLowerCase().indexOf(wunsch[i].toLowerCase()) >= 0; })[0];
    if (t) return t.name;
  }
  return 'Sonstiges';
}

/** Schreibt oder ersetzt den Vermögensstand des Monats, in Monatsreihenfolge. */
function maSnapshot_(monat, k) {
  if (!MA_KONTEN.some(function (x) { return k[x] !== ''; })) return;
  var sh = ensureSheet_('vermoegen_snapshots', ['monat', 'gesamt', 'bargeld', 'aktien', 'etfs', 'bank']);
  var data = sh.getDataRange().getValues(), header = data[0];
  var werte = { monat: "'" + monat, gesamt: maGesamt_(k), bargeld: num_(k.bargeld), aktien: num_(k.aktien), etfs: num_(k.etfs),
    bank: round2_(num_(k.giro) + num_(k.tagesgeld) + num_(k.tr_cash)), krypto: num_(k.krypto), sonstiges: num_(k.sonstiges), schulden: num_(k.schulden) };
  var row = header.map(function (h) { return werte[h] !== undefined ? werte[h] : ''; });
  var mc = header.indexOf('monat');
  var key = function (v) { return v instanceof Date ? fmtDate_(v).slice(0, 7) : String(v).slice(0, 7); };
  for (var i = 1; i < data.length; i++) {
    var m = key(data[i][mc]);
    if (m === monat) { sh.getRange(i + 1, 1, 1, row.length).setValues([row]); return; }
    if (m > monat) { sh.insertRowBefore(i + 1); sh.getRange(i + 1, 1, 1, row.length).setValues([row]); return; }
  }
  sh.appendRow(row);
}

/**
 * Einmalig: Monatsstände aus den Trade-Republic-Vermögensübersichten Juni bis November 2026
 * (Brokerage = Einzelaktien, Cash = TR-Guthaben, Crypto Wallet = Krypto) als abgeschlossene
 * Monatsabschlüsse übernehmen. Läuft beim ersten App-Start nach dem Update von selbst
 * (Merker in meta), bereits abgeschlossene Monate bleiben unverändert.
 */
var TR_UEBERSICHTEN_2026 = [
  ['2026-06', 31847.93, 74.38, 0], ['2026-07', 29450.23, 91.30, 9.69], ['2026-08', 30243.84, 5077.29, 11.98],
  ['2026-09', 31986.82, 7059.26, 13.10], ['2026-10', 30167.54, 48084.89, 0], ['2026-11', 29338.48, 48114.05, 0]
];
function trVermoegenNachtragen_() {
  var meta = {};
  if (hasTable_('meta')) readTable_('meta').forEach(function (m) { meta[m.schluessel] = m.wert; });
  if (meta.tr_uebersichten_2026) return null;
  var e = maEintraege_(), uebernommen = [];
  TR_UEBERSICHTEN_2026.forEach(function (x) {
    if (e[x[0]] && e[x[0]].status === 'abgeschlossen') return;
    api_monatsabschlussSave({ monat: x[0], status: 'abgeschlossen', konten: { aktien: x[1], tr_cash: x[2], krypto: x[3] || '' },
      einnahmen: { gehalt: '', sonder: [], investiert: 0 }, budget: {}, vertraege: [], bereiche: {},
      rueckblick: { gut: 'Aus der Trade-Republic-Vermögensübersicht übernommen (nur TR, ohne N26).' }, ausblick: {} });
    uebernommen.push(x[0]);
  });
  setMeta_('tr_uebersichten_2026', new Date().toISOString() + ' ' + uebernommen.join(','));
  return uebernommen;
}

/** Regel für die Glocke (wird in Hinweise.gs eingesammelt). */
function monatsabschlussHinweise_() {
  var e = maEintraege_(), f = maFaellig_(e);
  if (!f.faellig) return [];
  var entwurf = e[f.monat] && e[f.monat].status === 'entwurf';
  var text = f.ueberfaellig
    ? 'Der Abschluss für ' + maLabel_(f.monat) + ' ist noch offen. Dauert etwa 5 Minuten.'
    : (f.tageBisEnde === 0 ? 'Heute ist der letzte Tag im Monat.' : 'Noch ' + f.tageBisEnde + (f.tageBisEnde === 1 ? ' Tag' : ' Tage') + ' bis Monatsende.')
      + ' Kontostände, Einnahmen und Ausgaben kurz abgleichen.';
  return [{ id: 'monatsabschluss-' + f.monat, bereich: 'Haushalt & Cashflow', stufe: f.stufe,
    titel: (entwurf ? 'Monatsabschluss ' + maLabel_(f.monat) + ' fortsetzen' : 'Monatsabschluss ' + maLabel_(f.monat)),
    text: (entwurf ? 'Entwurf gespeichert. ' : '') + text,
    faellig: f.monat + '-' + ('0' + maLetzterTag_(f.monat)).slice(-2), link: '#monatsabschluss' }];
}


/**********************************************************************/
/* Abschnitt: Vorsorge                                                */
/**********************************************************************/

/**
 * Vorsorge & Arzttermine: Vorsorgeplan, Impfungen, Termine, Gesundheitsprofil und Befunde.
 *
 * Tabellen:
 *   vorsorge_profil     schluessel | wert  (Geburtsdatum, Geschlecht, Raucherstatus, Ärzte, Notfalldaten …)
 *   vorsorge_termine    Arzttermine; status = geplant | erledigt; ref = ID aus VORSORGE_KATALOG oder eigene ID
 *   vorsorge_impfungen  Jede einzelne Impfdosis aus dem Impfpass; impfung = ID aus IMPF_KATALOG
 *   vorsorge_plan       Anpassungen: eigene Untersuchungen oder abweichendes Intervall / ausgeblendet für Katalog-IDs
 *
 * Grundlage der Empfehlungen (Stand Dezember 2026):
 *   - Früherkennung der gesetzlichen Krankenkassen (G-BA-Richtlinien, KBV): Check-up, Hautkrebs, Darm,
 *     Prostata, Gebärmutterhals, Brust, Bauchaorta, Lungenkrebs-Screening (seit 1. April 2026)
 *   - STIKO-Impfkalender 2026 (Robert Koch-Institut)
 *   - Zahnärztliche Kontrolle nach BEMA (2× pro Jahr, Bonusheft 1× pro Kalenderjahr)
 * Die Einträge sind eine Orientierung und ersetzen nicht die Beratung durch Hausarzt oder Hausärztin.
 * Der Status wird hier im Backend berechnet, damit Oberfläche und Glocke dasselbe anzeigen.
 */

var VS_TERMIN_SPALTEN = ['id', 'datum', 'uhrzeit', 'ref', 'titel', 'fach', 'arzt', 'status', 'ergebnis', 'notiz', 'erstellt_am'];
var VS_IMPF_SPALTEN = ['id', 'impfung', 'datum', 'dosis', 'impfstoff', 'charge', 'arzt', 'notiz', 'erstellt_am'];
var VS_PLAN_SPALTEN = ['id', 'name', 'fach', 'intervall_monate', 'aus', 'notiz'];
var VS_UNTERORDNER = ['Befunde & Arztbriefe', 'Labor', 'Impfpass', 'Überweisungen & Rezepte', 'Rechnungen'];

/** Profilfelder, die gespeichert werden dürfen (alles andere wird ignoriert). */
var VS_PROFIL_FELDER = ['geburtsdatum', 'geschlecht', 'raucher', 'raucher_jahre', 'packungsjahre', 'versicherung', 'krankenkasse',
  'hausarzt', 'zahnarzt', 'hautarzt', 'augenarzt', 'weitere_aerzte', 'blutgruppe', 'allergien', 'vorerkrankungen', 'dauermedikation',
  'familie', 'risiken', 'notfallkontakt', 'organspende', 'patientenverfuegung', 'vorsorgevollmacht', 'ordner_id'];

/* ------------------------------------------------------------------ */
/* Katalog: Vorsorgeuntersuchungen                                     */
/* ------------------------------------------------------------------ */
// intervall: Monate; 0 = einmalig. ab/bis: Alter in Jahren (bis inklusive). g: 'm' | 'w' | '' (alle).
// kasse: 'GKV' = Kassenleistung, 'teilweise' = je nach Kasse/Bonus, 'selbst' = meist Selbstzahler (IGeL).
var VORSORGE_KATALOG = [
  { id: 'checkup_jung', name: 'Gesundheits-Check-up (einmalig 18–34)', fach: 'Hausarzt', kat: 'Check-up', intervall: 0, ab: 18, bis: 34, kasse: 'GKV',
    info: 'Einmal zwischen 18 und 34: Anamnese, körperliche Untersuchung, Blutdruck, Impfstatus. Blutwerte (Cholesterin, Zucker) nur bei Risiko, zum Beispiel familiärer Vorbelastung oder Übergewicht.' },
  { id: 'checkup', name: 'Gesundheits-Check-up', fach: 'Hausarzt', kat: 'Check-up', intervall: 36, ab: 35, kasse: 'GKV',
    info: 'Ab 35 alle 3 Jahre: Untersuchung, Blutdruck, Cholesterin, Blutzucker, Urin und Impfcheck. Einmalig ist ein Test auf Hepatitis B und C enthalten.' },
  { id: 'zahn', name: 'Zahnärztliche Kontrolle', fach: 'Zahnarzt', kat: 'Zähne', intervall: 6, ab: 18, kasse: 'GKV',
    info: 'Zweimal im Jahr übernimmt die Kasse die Kontrolle. Mindestens einmal pro Kalenderjahr ins Bonusheft stempeln lassen: nach 5 Jahren lückenlos gibt es 70 % statt 60 % Festzuschuss für Zahnersatz, nach 10 Jahren 75 %.' },
  { id: 'zahnstein', name: 'Zahnsteinentfernung', fach: 'Zahnarzt', kat: 'Zähne', intervall: 12, ab: 18, kasse: 'GKV',
    info: 'Einmal pro Kalenderjahr Kassenleistung, meist zusammen mit der Kontrolle.' },
  { id: 'pzr', name: 'Professionelle Zahnreinigung', fach: 'Zahnarzt', kat: 'Zähne', intervall: 12, ab: 18, kasse: 'teilweise',
    info: 'Ein- bis zweimal pro Jahr sinnvoll. Viele Kassen geben einen Zuschuss (oft 40–80 € pro Jahr), Beleg einreichen.' },
  { id: 'haut', name: 'Hautkrebs-Screening', fach: 'Hautarzt oder Hausarzt', kat: 'Krebsfrüherkennung', intervall: 24, ab: 35, kasse: 'GKV',
    info: 'Ab 35 alle 2 Jahre Ganzkörper-Untersuchung der Haut. Viele Kassen zahlen es als Zusatzleistung schon ab 18 oder 20, bei der eigenen Kasse nachfragen. Bei vielen Muttermalen oder Hautkrebs in der Familie früher beginnen.', fam: 'hautkrebs' },
  { id: 'prostata', name: 'Krebsfrüherkennung Prostata & Genitale', fach: 'Urologe oder Hausarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 45, g: 'm', kasse: 'GKV',
    info: 'Ab 45 jährlich: Abtasten von Prostata, Genitalien und Lymphknoten. Der PSA-Test ist eine Selbstzahlerleistung, Nutzen vorher besprechen.', fam: 'prostatakrebs' },
  { id: 'hoden', name: 'Hoden selbst abtasten', fach: 'Selbstuntersuchung', kat: 'Selbstuntersuchung', intervall: 1, ab: 18, bis: 45, g: 'm', kasse: 'selbst', optional: true,
    info: 'Hodenkrebs tritt vor allem zwischen 20 und 45 auf. Einmal im Monat nach dem Duschen abtasten, Veränderungen ärztlich abklären lassen.' },
  { id: 'gyn', name: 'Gynäkologische Krebsfrüherkennung', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 20, g: 'w', kasse: 'GKV',
    info: '20–34: jährlich Untersuchung mit Zellabstrich (Pap). Ab 35: jährliche Untersuchung, Abstrich mit HPV-Test (Ko-Test) alle 3 Jahre.' },
  { id: 'chlamydien', name: 'Chlamydien-Test', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 18, bis: 24, g: 'w', kasse: 'GKV',
    info: 'Bis zum 25. Geburtstag einmal jährlich als Urintest.' },
  { id: 'brust', name: 'Brust abtasten (ärztlich)', fach: 'Frauenarzt', kat: 'Krebsfrüherkennung', intervall: 12, ab: 30, g: 'w', kasse: 'GKV',
    info: 'Ab 30 jährlich, mit Anleitung zur Selbstuntersuchung.', fam: 'brustkrebs' },
  { id: 'mammo', name: 'Mammographie-Screening', fach: 'Screening-Zentrum', kat: 'Krebsfrüherkennung', intervall: 24, ab: 50, bis: 75, g: 'w', kasse: 'GKV',
    info: '50–75 alle 2 Jahre, die Einladung kommt per Post. Seit Juli 2024 können sich Frauen von 70 bis 75 selbst anmelden.', fam: 'brustkrebs' },
  { id: 'darm_test', name: 'Darmkrebs: Stuhltest (iFOBT)', fach: 'Hausarzt', kat: 'Krebsfrüherkennung', intervall: 24, ab: 50, kasse: 'GKV',
    info: 'Ab 50 alle 2 Jahre ein immunologischer Stuhltest, solange keine Darmspiegelung in den letzten 10 Jahren war. Seit 2025 gilt das für Männer und Frauen gleich.', fam: 'darmkrebs' },
  { id: 'darm_kolo', name: 'Darmkrebs: Darmspiegelung', fach: 'Gastroenterologe', kat: 'Krebsfrüherkennung', intervall: 120, ab: 50, max: 2, kasse: 'GKV',
    info: 'Ab 50 zwei Darmspiegelungen im Abstand von mindestens 10 Jahren (ab 65 eine). Bei Darmkrebs bei Eltern oder Geschwistern deutlich früher, meist 10 Jahre vor deren Erkrankungsalter.', fam: 'darmkrebs' },
  { id: 'aorta', name: 'Ultraschall Bauchaorta', fach: 'Hausarzt', kat: 'Krebsfrüherkennung', intervall: 0, ab: 65, g: 'm', kasse: 'GKV',
    info: 'Männer ab 65 einmalig: Früherkennung einer Erweiterung der Bauchschlagader (Aneurysma).' },
  { id: 'lunge', name: 'Lungenkrebs-Screening (Niedrigdosis-CT)', fach: 'Radiologie', kat: 'Krebsfrüherkennung', intervall: 12, ab: 50, bis: 75, kasse: 'GKV', raucher: true,
    info: 'Seit 1. April 2026 Kassenleistung für aktuelle und ehemalige starke Raucher von 50 bis 75: mindestens 25 Jahre geraucht und mindestens 15 Packungsjahre. Alle 12 Monate.' },
  { id: 'blut_vegan', name: 'Blutbild & Nährstoffe (vegan)', fach: 'Hausarzt', kat: 'Empfohlen für dich', intervall: 12, ab: 18, kasse: 'teilweise', vegan: true,
    info: 'Bei veganer Ernährung jährlich: Vitamin B12 (Holo-TC), Vitamin D, Ferritin, Zink, Jod, Omega-3-Index, Blutbild. Kleines Blutbild zahlt die Kasse bei Anlass, Nährstoffe oft selbst.' },
  { id: 'sport', name: 'Sportmedizinische Untersuchung', fach: 'Sportmediziner', kat: 'Empfohlen für dich', intervall: 24, ab: 18, kasse: 'teilweise', optional: true,
    info: 'Vor einem Halbmarathon oder intensivem Training sinnvoll: Ruhe- und Belastungs-EKG, Lunge, Blutdruck. Viele Kassen zahlen einen Zuschuss (oft 60–120 € alle 2 Jahre).' },
  { id: 'augen', name: 'Augenarzt-Kontrolle', fach: 'Augenarzt', kat: 'Empfohlen für dich', intervall: 36, ab: 18, kasse: 'selbst', optional: true,
    info: 'Ohne Beschwerden kein Kassenprogramm. Bis 40 bei Bedarf, ab 40 alle 2–3 Jahre mit Augeninnendruck (Glaukom, Selbstzahler), bei Glaukom in der Familie früher.', fam: 'glaukom' }
];

/* ------------------------------------------------------------------ */
/* Katalog: Impfungen (STIKO 2026, Erwachsene)                         */
/* ------------------------------------------------------------------ */
// art: 'standard' | 'indikation' | 'reise'. intervall: Monate bis Auffrischung, 0 = keine regelmäßige Auffrischung.
// dosen: Dosen bis zum vollständigen Schutz.
var IMPF_KATALOG = [
  { id: 'td', name: 'Tetanus & Diphtherie', art: 'standard', intervall: 120, dosen: 1,
    info: 'Alle 10 Jahre auffrischen. Steht kein Datum im Impfpass, ärztlich prüfen lassen.' },
  { id: 'pertussis', name: 'Keuchhusten (Pertussis)', art: 'standard', intervall: 0, dosen: 1,
    info: 'Als Erwachsener einmal zusammen mit der nächsten Tetanus-Auffrischung (Kombiimpfstoff Tdap). In jeder Schwangerschaft erneut.' },
  { id: 'polio', name: 'Kinderlähmung (Polio)', art: 'standard', intervall: 0, dosen: 1,
    info: 'Wer als Kind grundimmunisiert wurde und eine Auffrischung als Jugendlicher hatte, ist geschützt. Fehlt die Auffrischung, einmal nachholen (oft als Vierfach-Impfstoff mit Tdap).' },
  { id: 'mmr', name: 'Masern, Mumps, Röteln', art: 'standard', intervall: 0, dosen: 2,
    info: 'Für alle nach 1970 Geborenen: zwei Impfungen im Impfpass gelten als vollständig. Bei nur einer oder unklarer Impfung einmal MMR nachholen.' },
  { id: 'covid', name: 'COVID-19', art: 'standard', intervall: 12, dosen: 3,
    info: 'Unter 60: Basisimmunität aus drei Kontakten (Impfung oder Infektion) reicht. Ab 60 und bei Grunderkrankungen jährlich im Herbst auffrischen.' },
  { id: 'grippe', name: 'Grippe (Influenza)', art: 'standard', intervall: 12, dosen: 1,
    info: 'Ab 60 jährlich im Oktober oder November. Jünger nur bei Grunderkrankung, Schwangerschaft, Gesundheitsberuf oder engem Tierkontakt (neu seit 2026).' },
  { id: 'pneumo', name: 'Pneumokokken', art: 'standard', intervall: 0, dosen: 1,
    info: 'Ab 60 einmal mit dem 20-valenten Konjugatimpfstoff. Früher bei bestimmten Grunderkrankungen.' },
  { id: 'zoster', name: 'Gürtelrose (Herpes zoster)', art: 'standard', intervall: 0, dosen: 2,
    info: 'Ab 60 zwei Dosen im Abstand von 2–6 Monaten. Seit 2026 schon ab 18 bei Immunschwäche oder schweren chronischen Krankheiten.' },
  { id: 'rsv', name: 'RSV', art: 'standard', intervall: 0, dosen: 1,
    info: 'Ab 75 einmal. Von 60 bis 74 bei schweren Grunderkrankungen oder im Pflegeheim.' },
  { id: 'hepb', name: 'Hepatitis B', art: 'indikation', intervall: 0, dosen: 3,
    info: 'Seit 1995 Teil der Kinderimpfungen, im Impfpass nachsehen. Für Erwachsene bei Gesundheitsberuf, chronischer Krankheit oder erhöhtem Risiko. Drei Dosen.' },
  { id: 'fsme', name: 'FSME (Zecken)', art: 'indikation', intervall: 60, dosen: 3,
    info: 'Für Aufenthalte in Risikogebieten (große Teile Bayerns und Baden-Württembergs, Teile Hessens, Thüringens, Sachsens). Drei Dosen, erste Auffrischung nach 3 Jahren, dann alle 5 Jahre (ab 50 bzw. 60 je nach Impfstoff alle 3 Jahre).' },
  { id: 'menacwy', name: 'Meningokokken ACWY', art: 'indikation', intervall: 0, dosen: 1, bis: 25,
    info: 'Seit 2026 Standard für 12- bis 14-Jährige, Nachholen bis 25. Älter nur bei Indikation oder Reisen.' },
  { id: 'hpv', name: 'HPV', art: 'indikation', intervall: 0, dosen: 2, bis: 26,
    info: 'Kassenleistung bis 17. Danach Nachholen möglich, viele Kassen zahlen bis 26. Nutzen ärztlich besprechen.' },
  { id: 'hepa', name: 'Hepatitis A', art: 'reise', intervall: 0, dosen: 2,
    info: 'Für Reisen in Länder mit schlechterer Hygiene. Zwei Dosen im Abstand von 6–12 Monaten, danach meist lebenslanger Schutz.' },
  { id: 'reise', name: 'Weitere Reiseimpfungen', art: 'reise', intervall: 0, dosen: 1,
    info: 'Typhus, Tollwut, Gelbfieber, Japanische Enzephalitis, Cholera, Dengue, Chikungunya (seit 2026 bei Ausbrüchen empfohlen). Etwa 6–8 Wochen vor der Reise beraten lassen. Welche Impfung es war, unter „Impfstoff“ eintragen.' }
];

var VS_FAMILIE = { darmkrebs: 'Darmkrebs', brustkrebs: 'Brust- oder Eierstockkrebs', prostatakrebs: 'Prostatakrebs', hautkrebs: 'Hautkrebs / Melanom',
  herz: 'Herzinfarkt oder Schlaganfall vor 60', diabetes: 'Diabetes', glaukom: 'Grüner Star (Glaukom)' };
var VS_RISIKEN = { chronisch: 'Chronische Erkrankung', immun: 'Immunschwäche', gesundheitsberuf: 'Gesundheits- oder Pflegeberuf',
  tierkontakt: 'Enger Tierkontakt (Schweine, Geflügel, Wildvögel)', fsme: 'Aufenthalte in FSME-Gebieten', reisen: 'Fernreisen', schwanger: 'Schwangerschaft oder Kinderwunsch' };

/* ------------------------------------------------------------------ */
/* Speicher                                                            */
/* ------------------------------------------------------------------ */

function ensureVorsorge_() {
  ensureSheet_('vorsorge_profil', ['schluessel', 'wert']);
  ensureSheet_('vorsorge_termine', VS_TERMIN_SPALTEN);
  ensureSheet_('vorsorge_impfungen', VS_IMPF_SPALTEN);
  ensureSheet_('vorsorge_plan', VS_PLAN_SPALTEN);
}

function vsProfil_() {
  var p = {};
  if (hasTable_('vorsorge_profil')) readTable_('vorsorge_profil').forEach(function (r) { if (r.schluessel) p[r.schluessel] = String(r.wert); });
  return p;
}

function vsText_(v, max) { return v === null || v === undefined || v === '' ? '' : "'" + String(v).slice(0, max || 300); }
function vsDatum_(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''; }

function addMonate_(datum, m) {
  var y = +datum.slice(0, 4), mo = +datum.slice(5, 7) - 1 + m, d = +datum.slice(8, 10);
  var ny = y + Math.floor(mo / 12), nm = ((mo % 12) + 12) % 12;
  var last = new Date(ny, nm + 1, 0).getDate();
  return ny + '-' + ('0' + (nm + 1)).slice(-2) + '-' + ('0' + Math.min(d, last)).slice(-2);
}

/* ------------------------------------------------------------------ */
/* Auswertung                                                          */
/* ------------------------------------------------------------------ */

function vsKontext_() {
  var p = vsProfil_(), e = einstellungen_(), heute = heute_();
  var geb = vsDatum_(p.geburtsdatum), alter = null;
  if (geb) {
    alter = +heute.slice(0, 4) - +geb.slice(0, 4);
    if (heute.slice(5) < geb.slice(5)) alter--;
  } else if (num_(e.alter) > 0) alter = num_(e.alter);
  var liste = function (s) { return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x && x !== 'keine'; }); };
  return { p: p, heute: heute, geb: geb, alter: alter, g: p.geschlecht || '', fam: liste(p.familie), risiken: liste(p.risiken),
    vegan: String(e.ernaehrung || '').toLowerCase() === 'vegan', raucher: p.raucher || '' };
}

/** Datum, an dem jemand ein Alter erreicht (oder null ohne Geburtsdatum). */
function vsAbDatum_(k, alter) {
  if (k.geb) return (+k.geb.slice(0, 4) + alter) + k.geb.slice(4);
  if (k.alter !== null) return (+k.heute.slice(0, 4) + (alter - k.alter)) + '-01-01';
  return null;
}

function vsStatus_(letzte, intervall, k, bald) {
  if (!letzte) return { status: 'offen', faellig: k.heute };
  if (!intervall) return { status: 'erledigt', faellig: null };
  var f = addMonate_(letzte, intervall), t = tageBis_(f);
  return { status: t < 0 ? 'ueberfaellig' : t <= (bald || 60) ? 'bald' : 'ok', faellig: f };
}

function vsUntersuchungen_(k, termine, plan) {
  var erledigt = {}, geplant = {};
  termine.forEach(function (t) {
    if (!t.ref) return;
    var d = String(t.datum).slice(0, 10);
    if (t.status === 'erledigt') (erledigt[t.ref] = erledigt[t.ref] || []).push(d);
    else if (d >= k.heute && (!geplant[t.ref] || d < geplant[t.ref].datum)) geplant[t.ref] = { datum: d, id: t.id, uhrzeit: t.uhrzeit || '' };
  });
  var anp = {};
  plan.forEach(function (r) { anp[r.id] = r; });
  var items = VORSORGE_KATALOG.map(function (u) {
    var o = { id: u.id, name: u.name, fach: u.fach, kat: u.kat, intervall: u.intervall, kasse: u.kasse, info: u.info, optional: !!u.optional, eigen: false };
    var a = anp[u.id];
    if (a && String(a.intervall_monate) !== '') o.intervall = num_(a.intervall_monate);
    o.aus = !!(a && bool_(a.aus));
    o.famHinweis = u.fam && k.fam.indexOf(u.fam) >= 0 ? 'Familiäre Vorbelastung: früher oder häufiger mit deiner Ärztin oder deinem Arzt besprechen.' : '';
    var liste = (erledigt[u.id] || []).sort();
    o.letzte = liste.length ? liste[liste.length - 1] : null;
    o.anzahl = liste.length;
    o.geplant = geplant[u.id] || null;
    // Wer ist gemeint?
    var ab = u.ab;
    if (u.id === 'darm_kolo' && o.famHinweis) ab = 40;
    if (u.g && k.g && u.g !== k.g) o.relevanz = 'nein';
    else if (u.raucher && !(k.raucher === 'aktiv' || k.raucher === 'ehemals')) o.relevanz = 'nein';
    else if (u.raucher && (num_(k.p.raucher_jahre) < 25 || num_(k.p.packungsjahre) < 15)) o.relevanz = 'nein';
    else if (u.vegan && !k.vegan) o.relevanz = 'nein';
    else if (k.alter !== null && u.bis && k.alter > u.bis) o.relevanz = o.anzahl ? 'vorbei' : 'nein';
    else if (k.alter !== null && ab && k.alter < ab) { o.relevanz = 'spaeter'; o.ab = ab; o.abDatum = vsAbDatum_(k, ab); }
    else o.relevanz = u.g && !k.g ? 'pruefen' : 'ja';
    if (o.relevanz === 'ja' || o.relevanz === 'pruefen') {
      var s = vsStatus_(o.letzte, o.intervall, k);
      if (u.max && o.anzahl >= u.max) s = { status: 'erledigt', faellig: null };
      if (u.optional && !o.letzte) s = { status: 'optional', faellig: null };
      o.status = s.status; o.faellig = s.faellig;
    } else if (o.relevanz === 'spaeter') { o.status = 'spaeter'; o.faellig = o.abDatum; }
    else { o.status = 'nicht_relevant'; o.faellig = null; }
    return o;
  });
  // Stuhltest entfällt, solange eine Darmspiegelung jünger als 10 Jahre ist.
  var kolo = items.filter(function (x) { return x.id === 'darm_kolo'; })[0], test = items.filter(function (x) { return x.id === 'darm_test'; })[0];
  if (kolo && test && kolo.letzte && addMonate_(kolo.letzte, 120) >= k.heute && test.relevanz === 'ja') { test.status = 'ok'; test.faellig = addMonate_(kolo.letzte, 120); test.ersetzt = 'Nicht nötig: Darmspiegelung vom ' + kolo.letzte + '.'; }
  // Eigene Einträge
  plan.filter(function (r) { return !VORSORGE_KATALOG.some(function (u) { return u.id === r.id; }); }).forEach(function (r) {
    var liste = (erledigt[r.id] || []).sort(), letzte = liste.length ? liste[liste.length - 1] : null;
    var s = vsStatus_(letzte, num_(r.intervall_monate), k);
    items.push({ id: r.id, name: r.name, fach: r.fach, kat: 'Eigene', intervall: num_(r.intervall_monate), kasse: '', info: r.notiz || '',
      optional: false, eigen: true, aus: bool_(r.aus), letzte: letzte, anzahl: liste.length, geplant: geplant[r.id] || null,
      relevanz: 'ja', status: s.status, faellig: s.faellig, famHinweis: '' });
  });
  return items;
}

function vsImpfungen_(k, impfungen) {
  var proImpf = {};
  impfungen.forEach(function (i) { (proImpf[i.impfung] = proImpf[i.impfung] || []).push(String(i.datum).slice(0, 10)); });
  var r = function (x) { return k.risiken.indexOf(x) >= 0; };
  var a = k.alter === null ? 30 : k.alter;
  return IMPF_KATALOG.map(function (u) {
    var liste = (proImpf[u.id] || []).sort(), n = liste.length, letzte = n ? liste[n - 1] : null;
    var o = { id: u.id, name: u.name, art: u.art, intervall: u.intervall, dosen: u.dosen, info: u.info, anzahl: n, letzte: letzte, empfehlung: 'ja' };
    // Empfehlung für diese Person
    if (u.id === 'covid') o.intervall = a >= 60 || r('chronisch') || r('immun') ? 12 : 0;
    if (u.id === 'grippe' && !(a >= 60 || r('chronisch') || r('gesundheitsberuf') || r('tierkontakt') || r('schwanger') || r('immun'))) o.empfehlung = 'optional';
    if (u.id === 'pneumo' && a < 60 && !(r('chronisch') || r('immun'))) { o.empfehlung = 'spaeter'; o.ab = 60; }
    if (u.id === 'zoster' && a < 60 && !r('immun') && !(a >= 50 && r('chronisch'))) { o.empfehlung = 'spaeter'; o.ab = 60; }
    if (u.id === 'rsv' && a < 75 && !(a >= 60 && r('chronisch'))) { o.empfehlung = 'spaeter'; o.ab = a < 60 ? 60 : 75; }
    if (u.id === 'hepb' && !(r('gesundheitsberuf') || r('chronisch') || r('immun'))) o.empfehlung = 'optional';
    if (u.id === 'fsme' && !r('fsme')) o.empfehlung = 'optional';
    if ((u.id === 'menacwy' || u.id === 'hpv') && a > u.bis) o.empfehlung = 'optional';
    if (u.art === 'reise') o.empfehlung = r('reisen') ? 'reise' : 'optional';
    if (o.empfehlung === 'spaeter') o.abDatum = vsAbDatum_(k, o.ab);
    // Status
    if (o.empfehlung === 'spaeter') { o.status = n ? 'ok' : 'spaeter'; o.faellig = n ? null : o.abDatum; }
    else if (n === 0) { o.status = o.empfehlung === 'ja' ? 'offen' : 'optional'; o.faellig = o.empfehlung === 'ja' ? k.heute : null; }
    else if (n < u.dosen) {
      o.status = 'grundimmunisierung'; o.faellig = null;
      o.text = n + ' von ' + u.dosen + ' Dosen';
    } else if (o.intervall) {
      var iv = u.id === 'fsme' && n === u.dosen ? 36 : o.intervall;   // FSME: erste Auffrischung nach 3 Jahren
      var s = vsStatus_(letzte, iv, k, u.id === 'td' ? 180 : 60);
      if (u.id === 'grippe' || u.id === 'covid') {   // Saisonimpfung: fällig ab Oktober, wenn diese Saison noch nicht geimpft
        var saison = +k.heute.slice(5, 7) >= 9 ? k.heute.slice(0, 4) + '-09-01' : (+k.heute.slice(0, 4) - 1) + '-09-01';
        var naechsteSaison = +k.heute.slice(5, 7) >= 9 ? (+k.heute.slice(0, 4) + 1) + '-10-01' : k.heute.slice(0, 4) + '-10-01';
        s = letzte >= saison ? { status: 'ok', faellig: naechsteSaison } : +k.heute.slice(5, 7) >= 10 || +k.heute.slice(5, 7) <= 2 ? { status: 'offen', faellig: k.heute } : { status: 'bald', faellig: naechsteSaison };
      }
      o.status = s.status; o.faellig = s.faellig;
    } else { o.status = 'erledigt'; o.faellig = null; }
    return o;
  });
}

/** Welche Daten noch fehlen: Checkliste für den Einstieg. */
function vsCheckliste_(k, impfungen, termine) {
  var p = k.p, hatErledigt = termine.some(function (t) { return t.status === 'erledigt'; });
  return [
    { id: 'geburtsdatum', t: 'Geburtsdatum', d: 'Bestimmt, ab wann welche Untersuchung gilt.', ok: !!k.geb },
    { id: 'geschlecht', t: 'Geschlecht', d: 'Einige Früherkennungen gelten nur für Männer oder Frauen.', ok: !!p.geschlecht },
    { id: 'raucher', t: 'Raucherstatus', d: 'Für das Lungenkrebs-Screening ab 50.', ok: !!p.raucher },
    { id: 'aerzte', t: 'Hausarzt und Zahnarzt', d: 'Name, Telefon, Praxis. Hautarzt und Augenarzt, wenn vorhanden.', ok: !!(p.hausarzt && p.zahnarzt) },
    { id: 'impfpass', t: 'Impfpass übertragen', d: 'Jede Impfung mit Datum. Mindestens Tetanus, MMR, Polio, COVID.', ok: impfungen.length >= 3 },
    { id: 'letzte', t: 'Letzte Untersuchungen', d: 'Aus Bonusheft, Arztbriefen oder Gedächtnis: wann warst du zuletzt beim Zahnarzt, Check-up, Hautarzt?', ok: hatErledigt },
    { id: 'familie', t: 'Familiäre Vorbelastung', d: 'Krebs, Herz-Kreislauf oder Diabetes bei Eltern oder Geschwistern verschiebt Empfehlungen nach vorn.', ok: !!p.familie },
    { id: 'notfall', t: 'Notfalldaten', d: 'Blutgruppe, Allergien, Dauermedikation, Notfallkontakt.', ok: !!(p.notfallkontakt && (p.allergien || p.blutgruppe)) },
    { id: 'vorsorgedokumente', t: 'Organspende, Patientenverfügung, Vorsorgevollmacht', d: 'Ob es sie gibt und wo sie liegen. Organspende kannst du im Online-Register eintragen.', ok: !!(p.organspende && p.patientenverfuegung && p.vorsorgevollmacht) }
  ];
}

/* ------------------------------------------------------------------ */
/* Öffentliche API                                                     */
/* ------------------------------------------------------------------ */

function api_vorsorge() {
  ensureVorsorge_();
  var k = vsKontext_();
  var termine = readTable_('vorsorge_termine').map(function (t) { t.datum = String(t.datum).slice(0, 10); return t; })
    .sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });
  var impfungen = readTable_('vorsorge_impfungen').map(function (i) { i.datum = String(i.datum).slice(0, 10); return i; })
    .sort(function (a, b) { return a.datum < b.datum ? 1 : -1; });
  var plan = readTable_('vorsorge_plan');
  var profil = {};
  VS_PROFIL_FELDER.forEach(function (f) { profil[f] = k.p[f] || ''; });
  return {
    heute: k.heute, alter: k.alter, profil: profil,
    untersuchungen: vsUntersuchungen_(k, termine, plan),
    impfungen: vsImpfungen_(k, impfungen),
    impfDosen: impfungen, termine: termine,
    checkliste: vsCheckliste_(k, impfungen, termine),
    familie: VS_FAMILIE, risiken: VS_RISIKEN, unterordner: VS_UNTERORDNER,
    katalog: { impfungen: IMPF_KATALOG.map(function (i) { return { id: i.id, name: i.name }; }) },
    stand: 'Dezember 2026 · G-BA/KBV-Früherkennung, STIKO-Impfkalender 2026'
  };
}

function api_vorsorgeProfilSave(werte) {
  ensureVorsorge_();
  var sh = db_().getSheetByName('vorsorge_profil');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var data = sh.getDataRange().getValues();
    Object.keys(werte || {}).forEach(function (key) {
      if (VS_PROFIL_FELDER.indexOf(key) < 0 || key === 'ordner_id') return;
      var v = key === 'geburtsdatum' ? vsDatum_(werte[key]) : String(werte[key] === null || werte[key] === undefined ? '' : werte[key]).slice(0, 500);
      for (var i = 1; i < data.length; i++) if (data[i][0] === key) { sh.getRange(i + 1, 2).setValue(vsText_(v, 500)); return; }
      sh.appendRow([key, vsText_(v, 500)]); data.push([key, v]);
    });
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

/** Termin anlegen/ändern: {id?, datum, uhrzeit, ref, titel, fach, arzt, status, ergebnis, notiz} */
function api_vorsorgeTerminSave(t) {
  ensureVorsorge_();
  var datum = vsDatum_(t && t.datum);
  if (!datum) throw new Error('Bitte ein gültiges Datum angeben.');
  var ref = String(t.ref || '').slice(0, 40);
  var kat = VORSORGE_KATALOG.filter(function (u) { return u.id === ref; })[0];
  var titel = String(t.titel || (kat ? kat.name : '')).trim().slice(0, 120);
  if (!titel) throw new Error('Bitte einen Anlass angeben.');
  var row = { datum: vsText_(datum), uhrzeit: /^\d{1,2}:\d{2}$/.test(t.uhrzeit || '') ? vsText_(t.uhrzeit) : '', ref: vsText_(ref, 40), titel: vsText_(titel, 120),
    fach: vsText_(t.fach || (kat ? kat.fach : ''), 80), arzt: vsText_(t.arzt, 120), status: t.status === 'erledigt' ? 'erledigt' : 'geplant',
    ergebnis: vsText_(t.ergebnis, 500), notiz: vsText_(t.notiz, 500) };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (!t.id || !updateById_('vorsorge_termine', t.id, row)) {
      row.id = "'t" + Utilities.getUuid().slice(0, 8); row.erstellt_am = "'" + new Date().toISOString();
      appendRow_('vorsorge_termine', row);
    }
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

function api_vorsorgeTerminDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_termine', id);
  return api_vorsorge();
}

/** Impfdosis anlegen/ändern: {id?, impfung, datum, dosis, impfstoff, charge, arzt, notiz} */
function api_vorsorgeImpfungSave(i) {
  ensureVorsorge_();
  var datum = vsDatum_(i && i.datum);
  if (!datum) throw new Error('Bitte ein gültiges Datum angeben.');
  if (!IMPF_KATALOG.some(function (x) { return x.id === i.impfung; })) throw new Error('Unbekannte Impfung.');
  var row = { impfung: vsText_(i.impfung, 20), datum: vsText_(datum), dosis: vsText_(i.dosis, 40), impfstoff: vsText_(i.impfstoff, 120),
    charge: vsText_(i.charge, 40), arzt: vsText_(i.arzt, 120), notiz: vsText_(i.notiz, 300) };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    if (!i.id || !updateById_('vorsorge_impfungen', i.id, row)) {
      row.id = "'m" + Utilities.getUuid().slice(0, 8); row.erstellt_am = "'" + new Date().toISOString();
      appendRow_('vorsorge_impfungen', row);
    }
  } finally { lock.releaseLock(); }
  return api_vorsorge();
}

function api_vorsorgeImpfungDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_impfungen', id);
  return api_vorsorge();
}

/** Plan anpassen: Katalog-ID mit {intervall_monate, aus} oder eigene Untersuchung {name, fach, intervall_monate, notiz}. */
function api_vorsorgePlanSave(r) {
  ensureVorsorge_();
  var istKatalog = VORSORGE_KATALOG.some(function (u) { return u.id === r.id; });
  var name = String(r.name || '').trim().slice(0, 80);
  if (!istKatalog && !name) throw new Error('Bitte einen Namen angeben.');
  var iv = r.intervall_monate === '' || r.intervall_monate === null || r.intervall_monate === undefined ? '' : Math.max(0, Math.min(240, Math.round(num_(r.intervall_monate))));
  var row = { name: vsText_(name, 80), fach: vsText_(r.fach, 80), intervall_monate: iv, aus: !!r.aus, notiz: vsText_(r.notiz, 300) };
  var id = r.id || ('e' + Utilities.getUuid().slice(0, 8));
  if (!updateById_('vorsorge_plan', id, row)) { row.id = "'" + id; appendRow_('vorsorge_plan', row); }
  return api_vorsorge();
}

function api_vorsorgePlanDelete(id) {
  ensureVorsorge_();
  deleteById_('vorsorge_plan', id);
  return api_vorsorge();
}

/* ---------- Befunde in Drive: Dashboard/dokumente/gesundheit ---------- */

function vsOrdner_() {
  ensureVorsorge_();
  var p = vsProfil_();
  if (p.ordner_id) { try { return DriveApp.getFolderById(p.ordner_id); } catch (e) { /* neu anlegen */ } }
  var f = subfolder_(DriveApp.getFolderById(CONFIG.folders.dokumente), 'gesundheit');
  VS_UNTERORDNER.forEach(function (u) { subfolder_(f, u); });
  var sh = db_().getSheetByName('vorsorge_profil'), data = sh.getDataRange().getValues(), gesetzt = false;
  for (var i = 1; i < data.length; i++) if (data[i][0] === 'ordner_id') { sh.getRange(i + 1, 2).setValue("'" + f.getId()); gesetzt = true; }
  if (!gesetzt) sh.appendRow(['ordner_id', "'" + f.getId()]);
  return f;
}

function api_vorsorgeDokumente() {
  var f = vsOrdner_(), out = [], ordner = [];
  var dateien = function (o, pfad) {
    var it = o.getFiles();
    while (it.hasNext()) {
      var d = it.next();
      out.push({ name: d.getName(), url: d.getUrl(), ordner: pfad, groesse: d.getSize(), datum: Utilities.formatDate(d.getLastUpdated(), CONFIG.zeitzone, 'yyyy-MM-dd') });
    }
  };
  dateien(f, '');
  var sub = f.getFolders();
  while (sub.hasNext()) { var s = sub.next(); ordner.push({ name: s.getName(), url: s.getUrl() }); dateien(s, s.getName()); }
  ordner.sort(function (a, b) { return VS_UNTERORDNER.indexOf(a.name) - VS_UNTERORDNER.indexOf(b.name); });
  return { url: f.getUrl(), ordner: ordner, dateien: out.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }) };
}

/** Upload aus der App: Datei als Base64, max. ca. 20 MB. */
function api_vorsorgeUpload(unterordner, name, mime, base64) {
  if (!base64 || base64.length > 28e6) throw new Error('Datei fehlt oder ist größer als 20 MB.');
  var f = vsOrdner_();
  var ziel = VS_UNTERORDNER.indexOf(unterordner) >= 0 ? subfolder_(f, unterordner) : f;
  var sauber = String(name || 'Dokument').replace(/[\\/:*?"<>|]/g, '-').slice(0, 120);
  ziel.createFile(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'application/octet-stream', sauber));
  return api_vorsorgeDokumente();
}

/* ---------- Hinweise (Glocke) ---------- */

function vorsorgeHinweise_() {
  if (!hasTable_('vorsorge_termine')) return [{ id: 'vorsorge-start', bereich: 'Vorsorge', stufe: 'info', titel: 'Vorsorge einrichten',
    text: 'Geburtsdatum, Impfpass und letzte Arztbesuche eintragen, dann erinnert dich das Dashboard an alle Termine.', link: '#vorsorge' }];
  var d = api_vorsorge(), out = [];
  var offen = [];
  d.untersuchungen.concat(d.impfungen.map(function (i) { i.impf = true; return i; })).forEach(function (x) {
    if (x.aus || x.optional) return;
    var name = (x.impf ? 'Impfung ' : '') + x.name;
    if (x.geplant) return;   // Termin steht schon
    if (x.status === 'ueberfaellig') out.push({ id: 'vs-' + x.id, bereich: 'Vorsorge', stufe: 'warnung', titel: name + ' ist fällig',
      text: 'Zuletzt am ' + fmtDe_(x.letzte) + '. Jetzt einen Termin vereinbaren.', faellig: x.faellig, link: '#vorsorge' });
    else if (x.status === 'bald' && tageBis_(x.faellig) <= 30) out.push({ id: 'vs-' + x.id, bereich: 'Vorsorge', stufe: 'info', titel: name + ' bald fällig',
      text: 'Fällig am ' + fmtDe_(x.faellig) + '. Termin rechtzeitig ausmachen.', faellig: x.faellig, link: '#vorsorge' });
    else if (x.status === 'offen') offen.push(name);
  });
  if (offen.length) out.push({ id: 'vs-offen', bereich: 'Vorsorge', stufe: 'info', titel: offen.length + ' Vorsorge-Punkte ohne Datum',
    text: offen.slice(0, 4).join(', ') + (offen.length > 4 ? ' und ' + (offen.length - 4) + ' weitere' : '') + '. Letztes Datum eintragen oder Termin planen.', link: '#vorsorge' });
  d.termine.forEach(function (t) {
    if (t.status !== 'geplant') return;
    var tage = tageBis_(t.datum);
    if (tage >= 0 && tage <= 7) out.push({ id: 'vs-termin-' + t.id, bereich: 'Vorsorge', stufe: tage <= 1 ? 'warnung' : 'info',
      titel: (tage === 0 ? 'Heute' : tage === 1 ? 'Morgen' : 'In ' + tage + ' Tagen') + ': ' + t.titel + (t.uhrzeit ? ' um ' + t.uhrzeit : ''),
      text: [t.arzt, t.fach].filter(String).join(' · ') || 'Arzttermin', faellig: t.datum, link: '#vorsorge' });
    else if (tage < 0 && tage >= -60) out.push({ id: 'vs-nach-' + t.id, bereich: 'Vorsorge', stufe: 'info', titel: 'Wie war der Termin: ' + t.titel + '?',
      text: 'Termin vom ' + fmtDe_(t.datum) + ' als erledigt markieren, damit der nächste Termin richtig berechnet wird.', link: '#vorsorge' });
  });
  return out;
}

function fmtDe_(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('.') : ''; }


/**********************************************************************/
/* Abschnitt: Inventar (Geräte & Garantien)                           */
/**********************************************************************/

/**
 * Inventarliste der Wohnung: Geräte, Möbel und Wertsachen mit Kaufdaten, Garantie und Belegen.
 * Hauptzweck: Nachweis für die Hausratversicherung (Neuwert je Raum, Wertsachen, Fahrräder)
 * und Hinweise, bevor eine Garantie endet.
 *
 * Dokumente: Heute wird nur vermerkt, ob Beleg, Garantieschein und Foto vorhanden sind und wo sie
 * liegen (Spalte "ablage", z. B. "Ordner Haushalt" oder später ein NAS-Pfad). Mit dem NAS-Umzug
 * kommt die Datei-Ablage je Gegenstand dazu.
 *
 * Tabelle:
 *   inventar  id, name, raum, kategorie, hersteller, modell, seriennummer, kaufdatum, kaufpreis, neuwert,
 *             haendler, garantie_bis, beleg, garantieschein, foto, ablage, notiz, erstellt_am, geaendert_am
 */

var INV_SPALTEN = ['id', 'name', 'raum', 'kategorie', 'hersteller', 'modell', 'seriennummer', 'kaufdatum', 'kaufpreis', 'neuwert',
  'haendler', 'garantie_bis', 'beleg', 'garantieschein', 'foto', 'ablage', 'notiz', 'erstellt_am', 'geaendert_am'];
var INV_RAEUME = ['Wohnzimmer', 'Küche', 'Schlafzimmer', 'Arbeitszimmer', 'Bad', 'Flur', 'Gästezimmer', 'Keller & Abstellraum', 'Balkon & Terrasse', 'Sonstiges'];
var INV_KATEGORIEN = ['Elektronik', 'Haushaltsgeräte', 'Möbel', 'Küche & Geschirr', 'Kleidung', 'Sport & Freizeit', 'Fahrrad', 'Werkzeug',
  'Schmuck & Uhren', 'Kunst & Sammlung', 'Bücher & Medien', 'Textilien & Deko', 'Sonstiges'];
var INV_WERTSACHEN = ['Schmuck & Uhren', 'Kunst & Sammlung'];
var INV_RICHTWERT_QM = 650;   // übliche Versicherungssumme je m² für den Unterversicherungsverzicht

function ensureInventar_() { return ensureSheet_('inventar', INV_SPALTEN); }

function invZeile_(r) {
  return { id: String(r.id), name: String(r.name || ''), raum: String(r.raum || 'Sonstiges'), kategorie: String(r.kategorie || 'Sonstiges'),
    hersteller: String(r.hersteller || ''), modell: String(r.modell || ''), seriennummer: String(r.seriennummer || ''),
    kaufdatum: String(r.kaufdatum || '').slice(0, 10), kaufpreis: num_(r.kaufpreis), neuwert: r.neuwert === '' ? null : num_(r.neuwert),
    haendler: String(r.haendler || ''), garantie_bis: String(r.garantie_bis || '').slice(0, 10),
    beleg: istWahr_(r.beleg), garantieschein: istWahr_(r.garantieschein), foto: istWahr_(r.foto),
    ablage: String(r.ablage || ''), notiz: String(r.notiz || ''), geaendert_am: String(r.geaendert_am || '').slice(0, 10) };
}

function api_inventar() {
  ensureInventar_();
  var heute = heute_(), e = einstellungen_();
  var liste = readTable_('inventar').map(invZeile_).sort(function (a, b) { return a.raum === b.raum ? a.name.localeCompare(b.name) : a.raum.localeCompare(b.raum); });
  var wert = function (x) { return x.neuwert !== null && x.neuwert > 0 ? x.neuwert : x.kaufpreis; };
  var proRaum = {}, proKat = {}, summe = 0, kauf = 0, ohneBeleg = 0, wertsachen = 0, fahrrad = 0;
  liste.forEach(function (x) {
    var w = wert(x);
    x.wert = round2_(w);
    x.garantieTage = x.garantie_bis ? Math.round((new Date(x.garantie_bis + 'T12:00:00') - new Date(heute + 'T12:00:00')) / 864e5) : null;
    summe += w; kauf += x.kaufpreis;
    proRaum[x.raum] = round2_((proRaum[x.raum] || 0) + w);
    proKat[x.kategorie] = round2_((proKat[x.kategorie] || 0) + w);
    if (!x.beleg && w >= 300) ohneBeleg++;
    if (INV_WERTSACHEN.indexOf(x.kategorie) >= 0) wertsachen += w;
    if (x.kategorie === 'Fahrrad') fahrrad += w;
  });
  var vs = num_(e.hausrat_versicherungssumme), qm = num_(e.hausrat_wohnflaeche);
  return {
    heute: heute, liste: liste, raeume: INV_RAEUME, kategorien: INV_KATEGORIEN, wertsachenKategorien: INV_WERTSACHEN,
    summen: { neuwert: round2_(summe), kaufpreis: round2_(kauf), anzahl: liste.length, proRaum: proRaum, proKategorie: proKat,
      ohneBeleg: ohneBeleg, wertsachen: round2_(wertsachen), fahrrad: round2_(fahrrad),
      garantieAktiv: liste.filter(function (x) { return x.garantieTage !== null && x.garantieTage >= 0; }).length },
    hausrat: { versicherungssumme: vs || null, wohnflaeche: qm || null, richtwert: qm ? qm * INV_RICHTWERT_QM : null, richtwertQm: INV_RICHTWERT_QM,
      deckung: vs ? summe / vs : null, wertsachenGrenze: vs ? vs * 0.2 : null }
  };
}

function api_inventarSave(o) {
  ensureInventar_();
  o = o || {};
  var name = String(o.name || '').trim().slice(0, 80);
  if (!name) throw new Error('Bezeichnung fehlt.');
  var t = function (v, n) { return "'" + String(v || '').slice(0, n || 120); };
  var d = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? "'" + v : ''; };
  var garantie = d(o.garantie_bis);
  if (!garantie && /^\d{4}-\d{2}-\d{2}$/.test(String(o.kaufdatum || '')) && num_(o.garantie_monate) > 0) {
    garantie = "'" + addMonate_(o.kaufdatum, num_(o.garantie_monate));
  }
  var patch = {
    name: t(name, 80), raum: INV_RAEUME.indexOf(o.raum) >= 0 ? o.raum : 'Sonstiges', kategorie: INV_KATEGORIEN.indexOf(o.kategorie) >= 0 ? o.kategorie : 'Sonstiges',
    hersteller: t(o.hersteller, 60), modell: t(o.modell, 80), seriennummer: t(o.seriennummer, 60), kaufdatum: d(o.kaufdatum),
    kaufpreis: round2_(Math.max(0, num_(o.kaufpreis))), neuwert: o.neuwert === '' || o.neuwert === null || o.neuwert === undefined ? '' : round2_(Math.max(0, num_(o.neuwert))),
    haendler: t(o.haendler, 60), garantie_bis: garantie, beleg: o.beleg === true, garantieschein: o.garantieschein === true, foto: o.foto === true,
    ablage: t(o.ablage, 200), notiz: t(o.notiz, 300), geaendert_am: "'" + heute_()
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!o.id || !updateById_('inventar', o.id, patch)) {
      patch.id = 'i' + Utilities.getUuid().slice(0, 8);
      patch.erstellt_am = new Date().toISOString();
      appendRow_('inventar', patch);
    }
  } finally { lock.releaseLock(); }
  return api_inventar();
}

function api_inventarDelete(id) {
  ensureInventar_();
  deleteById_('inventar', id);
  return api_inventar();
}

function inventarHinweise_(e) {
  if (!hasTable_('inventar')) return [];
  var d = api_inventar(), out = [];
  d.liste.forEach(function (x) {
    if (x.garantieTage !== null && x.garantieTage >= 0 && x.garantieTage <= 30) out.push({ id: 'garantie-' + x.id, bereich: 'Geräte & Garantien', stufe: x.garantieTage <= 7 ? 'warnung' : 'info',
      titel: 'Garantie ' + x.name + (x.garantieTage === 0 ? ' endet heute' : ' endet in ' + x.garantieTage + (x.garantieTage === 1 ? ' Tag' : ' Tagen')),
      text: 'Funktioniert alles? Mängel jetzt noch melden.' + (x.ablage ? ' Beleg: ' + x.ablage + '.' : ''), faellig: x.garantie_bis, link: '#geraete' });
  });
  var h = d.hausrat;
  if (h.versicherungssumme && d.summen.neuwert > h.versicherungssumme) out.push({ id: 'hausrat-unterversichert', bereich: 'Geräte & Garantien', stufe: 'warnung',
    titel: 'Hausrat möglicherweise unterversichert', text: 'Inventar ' + Math.round(d.summen.neuwert) + ' € Neuwert, Versicherungssumme ' + Math.round(h.versicherungssumme) + ' €.', link: '#geraete' });
  return out;
}
