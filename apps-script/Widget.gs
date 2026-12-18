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
