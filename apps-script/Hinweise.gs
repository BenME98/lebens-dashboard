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
  function budgetUeberschritten(e) {
    var d = api_financeDashboard();
    return d.budgetStatus.filter(function (b) { return b.soll > 0 && b.ist / b.soll * 100 >= num_(e.budget_warnung_prozent); })
      .map(function (b) {
        var over = b.ist > b.soll;
        return { id: 'budget-' + b.kategorie, bereich: 'Haushalt & Cashflow', stufe: over ? 'dringend' : 'warnung',
          titel: 'Budget ' + b.kategorie + (over ? ' überschritten' : ' fast aufgebraucht'),
          text: Math.round(b.ist) + ' € von ' + Math.round(b.soll) + ' € ausgegeben.', link: '#cashflow' };
      });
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
