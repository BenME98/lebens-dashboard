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
  return { events: events, abruf: meta.dividenden_termine_abruf || null, fehler: meta.dividenden_termine_fehler || '', fx: fx };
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
  return { kalender: dividendenKalender_(), rebalancing: rebalancing_() };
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
