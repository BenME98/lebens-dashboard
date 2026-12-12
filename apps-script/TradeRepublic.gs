/**
 * Trade-Republic-Import (halbautomatisch)
 *
 * Ablauf: Transaktionsexport in der Trade-Republic-App erzeugen und die CSV in den
 * Drive-Ordner "Lebensdashboard Import/Trade Republic" legen. importTradeRepublic()
 * läuft täglich per Trigger (einmalig setupTrigger() ausführen) oder über den Button
 * im Dashboard. Doppelte Transaktionen werden über transaction_id erkannt,
 * verarbeitete Dateien landen im Unterordner "verarbeitet".
 *
 * Abgeleitete Tabellen (werden bei jedem Import neu berechnet):
 *   depot_positionen, depot_dividenden; Kennzahlen in meta (tr_*).
 */

var TR_FOLDER_ID = '1hWV4M7r8ZF1sbQPl8FrQlFqkX9LS2fRt';
var TR_COLUMNS = ['transaction_id', 'datetime', 'date', 'account_type', 'category', 'type', 'asset_class', 'name', 'symbol',
  'shares', 'price', 'amount', 'fee', 'tax', 'currency', 'original_amount', 'original_currency', 'fx_rate', 'description',
  'counterparty_name', 'counterparty_iban', 'payment_reference', 'mcc_code', 'importiert_am'];

/** Einmalig im Apps-Script-Editor ausführen: legt den täglichen Import an. */
function setupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'importTradeRepublic') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('importTradeRepublic').timeBased().everyDays(1).atHour(6).create();
}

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
    var folder = DriveApp.getFolderById(TR_FOLDER_ID);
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
  var tx = readTable_('tr_transaktionen').sort(function (a, b) { return a.datetime < b.datetime ? -1 : 1; });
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
      divs.push([r.date, r.symbol, r.name, round2_(amount), round2_(tax), round2_(amount + tax)]);
    }
  });
  var offen = Object.keys(pos).map(function (k) { return pos[k]; })
    .filter(function (x) { return Math.abs(x.anzahl) > 1e-6; })
    .sort(function (a, b) { return b.einstand - a.einstand; });
  writeTable_('depot_positionen', ['isin', 'name', 'art', 'anzahl', 'einstand', 'dividenden_gesamt', 'erster_kauf'],
    offen.map(function (x) { return [x.isin, x.name, x.art, round4_(x.anzahl), round2_(x.einstand), round2_(x.dividenden), x.erster_kauf]; }));
  writeTable_('depot_dividenden', ['datum', 'isin', 'name', 'brutto', 'steuer', 'netto'], divs);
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
