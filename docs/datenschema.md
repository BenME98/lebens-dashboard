# Datenschema (Lebensdashboard-DB, schema_version 1)

Jedes Blatt ist eine Tabelle, Zeile 1 = Spaltennamen. Blatt- und Spaltennamen sind die Schnittstelle des Backends.

| Blatt | Spalten | Bedeutung |
|---|---|---|
| `buchungen` | id, datum, typ, betrag, kategorie, unterkategorie, konto, notiz, vertrag_id, erstellt_am | Nur noch vom Monatsabschluss angelegt: Überzug des Budgets (aus dem N26-Notgroschen), außerplanmäßige Entnahmen, Abweichungen der Einnahmen. Die Budget-Unterkonten gelten als voll ausgegeben |
| `vertraege` | id, name, gruppe, betrag_monatlich, intervall, start, ende, kuendigungsfrist, anbieter, aktiv, notiz | Fixkosten, Abos, Versicherungen, Kredite. aktiv = FALSE markiert Lücken (z. B. Berufsunfähigkeit) |
| `budgets` | kategorie, betrag_monatlich, gueltig_ab | Monatliche Befüllung der Unterkonten (z. B. Ernährung, Spaß) |
| `einnahmen_plan` | name, betrag_monatlich, gueltig_ab | Geplante Einnahmen. Einträge mit „Ø“ am Anfang sind Info und zählen nicht zur Summe |
| `kategorien` | name, typ, gruppe, farbe | Auswahl im Formular |
| `konten` | id, name, art, notiz | Giro, Depot, Krypto, Bar |
| `positionen` | ticker, name, anzahl, branche, art | Depotpositionen |
| `dividenden` | monat, ticker, name, betrag_netto | Einzelne Ausschüttungen (2022–2024) |
| `dividenden_monat` | monat, betrag_netto | Monatssummen (2020–2024) |
| `vermoegen_snapshots` | monat, gesamt, bargeld, aktien, etfs, bank | Monatlicher Vermögensstand |
| `tr_transaktionen` | transaction_id, datetime, date, category, type, asset_class, name, symbol, shares, price, amount, fee, tax, … , importiert_am | Rohdaten aus dem Trade-Republic-Export, eindeutig über transaction_id |
| `depot_positionen` | isin, name, art, anzahl, einstand, dividenden_gesamt, erster_kauf | Abgeleitet: offene Positionen (bei jedem Import neu berechnet) |
| `depot_dividenden` | datum, isin, name, brutto, steuer, netto, stueck | Abgeleitet: jede Ausschüttung. Ersetzt `dividenden` und `dividenden_monat` als Quelle |
| `depot_meta` | isin, ticker, branche, nasdaq | Ticker und Branche je Wertpapier; nasdaq = TRUE holt angekündigte Termine von Nasdaq |
| `depot_ziele` | branche, ziel_prozent | Zielaufteilung fürs Rebalancing |
| `dividenden_termine` | isin, ticker, ex_datum, zahl_datum, betrag, waehrung, quelle, abgerufen_am | Angekündigte Dividenden (täglich um 5 Uhr aktualisiert) |
| `dividenden_prognose` | isin, name, datum, betrag, geschaetzt | Vom Kalender angekündigte Zahlungen; vergangene Tage werden eingefroren und mit den echten Zahlungen aus `depot_dividenden` verglichen |
| `inventar` | id, name, raum, kategorie, hersteller, modell, seriennummer, kaufdatum, kaufpreis, neuwert, haendler, garantie_bis, beleg, garantieschein, foto, ablage, notiz, erstellt_am, geaendert_am | Geräte & Garantien, Nachweis für die Hausratversicherung |
| `einkauf_basis` | id, artikel, menge, kategorie, notiz, aktiv, reihenfolge | Basis-Bestellung für den REWE Lieferservice; Rhythmus in `einstellungen.einkauf_rhythmus_tage`, letzte Bestellung in `meta.einkauf_letzte_bestellung` |
| `immobilien` | id, kuerzel, name, adresse, status, art, kaufdatum, wohnflaeche, garage, kaufpreis, makler_pct, notar_pct, grundbuch_pct, grest_pct, sonstige_nk_pct, kaltmiete, umlagefaehig_miete, afa_satz, gebaeudeanteil, mietausfall_pct, ihr_qm_jahr, weg_ruecklage, kostensteigerung, mietsteigerung, wertsteigerung, grenzsteuersatz, eigenkapital, notiz, ordner_id, geaendert_am | Objekte und Kalkulationen (status bestand/kalkulation), Aufbau wie „Finale Berechnung.xlsx“. Prozente als Dezimalzahl |
| `immo_darlehen` | id, immobilie_id, name, summe, zins, tilgung, rate, zinsbindung_bis, start | Annuitätendarlehen je Objekt |
| `immo_investitionen` | id, immobilie_id, was, kosten, steuerlich, wert, datum | Anfängliche Investitionen (sofort absetzbar oder aktiviert) |
| `immo_kosten` | id, immobilie_id, name, betrag, umlagefaehig | Laufende Bewirtschaftungskosten pro Monat |
| `training_einheiten` | id, name, wochentag, reihenfolge | Trainingstage (1 = Montag) |
| `training_uebungen` | id, einheit_id, name, gewicht, saetze, wdh, schritt_kg, reihenfolge, aktiv | Übungen je Einheit; gleichnamige Übungen teilen das Gewicht |
| `training_log` | id, datum, einheit_id, uebung_id, uebung, gewicht, saetze, wdh, erstellt_am | Eine Zeile je Übung pro bestätigtem Training, Basis für die Fortschrittskurve |
| `training_gewichte` | id, datum, uebung, gewicht_alt, gewicht_neu | Jede Gewichtsänderung, Basis für das Steigerungsintervall |
| `ernaehrung_log` | id, datum, protein_g, kcal, label, erstellt_am | Protein-Tracker |
| `ziele` | id, jahr, titel, bereich, art, quelle, start, ziel, stand, einheit, erledigt, notiz, reihenfolge, erstellt_am, geaendert_am | Jahresziele. art `zahl` (Start → Ziel) oder `erledigt` (Ja/Nein). Bei gesetzter quelle (`vermoegen`, `training`, `dividenden`) wird der Stand automatisch berechnet |
| `monatsabschluss` | monat, status, abgeschlossen_am, vermoegen, einnahmen, ausgaben, ueberschuss, sparquote, daten | Ein Eintrag je Monat (status entwurf/abgeschlossen). `daten` enthält alle Antworten des Fragebogens als JSON, inklusive der IDs der dabei angelegten Buchungen. Beim Abschließen werden `vermoegen_snapshots`, `buchungen`, `vertraege` und `einstellungen.koerpergewicht_kg` aktualisiert |
| `einstellungen` | schluessel, wert | Vom Nutzer pflegbar über die Einstellungen-Seite (Name, Kinder, Push-Kanal, Schwellenwerte) |
| `meta` | schluessel, wert | Schema-Version, Herkunft, Depot-Kennzahlen (`tr_einstand`, `tr_guthaben`, `tr_letzter_import` …) |

Datumsformat: `yyyy-MM-dd`, Monate `yyyy-MM`. Beträge in Euro als Zahl.
