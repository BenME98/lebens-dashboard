/**
 * Lebens-Dashboard – Backend (Google Apps Script)
 *
 * Datenbasis: Tabelle "Lebensdashboard-DB". Jedes Blatt ist eine Tabelle,
 * Zeile 1 enthält die Spaltennamen. Das Frontend spricht nur über die
 * öffentlichen API-Funktionen unten (api_*) mit dem Backend. Beim späteren
 * Umzug auf den NAS werden genau diese Funktionen als REST-Endpunkte
 * nachgebaut, das Frontend tauscht nur seinen API-Adapter.
 */

// Die Datenbasis wird immer per ID geöffnet (CONFIG.db in Config.gs).

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/** Alles für den Start der App in einem Aufruf. */
function api_bootstrap() {
  var sport = null;
  try { sport = api_sport(); } catch (e) { console.warn('Sport: ' + e); }
  var ziele = null;
  try { ziele = api_ziele(); } catch (e) { console.warn('Ziele: ' + e); }
  try { widgetEinrichten_(); } catch (e) { console.warn('Widget: ' + e); }
  return { finanzen: api_financeDashboard(), hinweise: hinweise_(), einstellungen: api_einstellungen(), sport: sport, ziele: ziele };
}

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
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

  var budgetStatus = readTable_('kategorien')
    .filter(function (k) { return k.typ === 'Ausgabe'; })
    .map(function (k) {
      var b = budgets.filter(function (x) { return x.kategorie === k.name; })[0];
      var soll = b ? num_(b.betrag_monatlich) : 0;
      return { kategorie: k.name, soll: soll, ist: proKat[k.name] || 0 };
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
      variabel: istAusgaben,
      einnahmenExtra: istEinnahmenExtra,
      ueberschuss: einnahmenSoll + istEinnahmenExtra - fix - istAusgaben
    },
    budgetStatus: budgetStatus,
    buchungen: buchungen.sort(function (a, b) { return a.datum < b.datum ? 1 : -1; }),
    kategorien: readTable_('kategorien'),
    vertraege: { gruppen: Object.keys(gruppen).map(function (k) { return gruppen[k]; }), luecken: luecken, summe: fix },
    vermoegen: vermoegen_(),
    dividenden: dividenden_(),
    depot: depotSummary_()
  };
}

/** Neue Buchung speichern. Erwartet {datum, typ, betrag, kategorie, notiz}. */
function api_addBuchung(b) {
  var betrag = num_(b.betrag);
  if (!(betrag > 0)) throw new Error('Betrag muss größer als 0 sein.');
  if (['Ausgabe', 'Einnahme'].indexOf(b.typ) < 0) throw new Error('Ungültiger Typ.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.datum)) throw new Error('Ungültiges Datum.');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    appendRow_('buchungen', {
      id: Utilities.getUuid(),
      datum: b.datum,
      typ: b.typ,
      betrag: betrag,
      kategorie: String(b.kategorie || 'Sonstiges').slice(0, 60),
      notiz: String(b.notiz || '').slice(0, 200),
      erstellt_am: new Date().toISOString()
    });
  } finally { lock.releaseLock(); }
  return api_financeDashboard(b.datum.slice(0, 7));
}

function api_deleteBuchung(id, monat) {
  deleteById_('buchungen', id);
  return api_financeDashboard(monat);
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
