# Datenschema (Lebensdashboard-DB, schema_version 1)

Jedes Blatt ist eine Tabelle, Zeile 1 = Spaltennamen. Blatt- und Spaltennamen sind die Schnittstelle des Backends.

| Blatt | Spalten | Bedeutung |
|---|---|---|
| `buchungen` | id, datum, typ, betrag, kategorie, unterkategorie, konto, notiz, vertrag_id, erstellt_am | Ist-Buchungen (typ = Ausgabe/Einnahme), manuell erfasst über die Web-App |
| `vertraege` | id, name, gruppe, betrag_monatlich, intervall, start, ende, kuendigungsfrist, anbieter, aktiv, notiz | Fixkosten, Abos, Versicherungen, Kredite. aktiv = FALSE markiert Lücken (z. B. Berufsunfähigkeit) |
| `budgets` | kategorie, betrag_monatlich, gueltig_ab | Soll für variable Kategorien |
| `einnahmen_plan` | name, betrag_monatlich, gueltig_ab | Geplante Einnahmen. Einträge mit „Ø“ am Anfang sind Info und zählen nicht zur Summe |
| `kategorien` | name, typ, gruppe, farbe | Auswahl im Formular |
| `konten` | id, name, art, notiz | Giro, Depot, Krypto, Bar |
| `positionen` | ticker, name, anzahl, branche, art | Depotpositionen |
| `dividenden` | monat, ticker, name, betrag_netto | Einzelne Ausschüttungen (2022–2024) |
| `dividenden_monat` | monat, betrag_netto | Monatssummen (2020–2024) |
| `vermoegen_snapshots` | monat, gesamt, bargeld, aktien, etfs, bank | Monatlicher Vermögensstand |
| `tr_transaktionen` | transaction_id, datetime, date, category, type, asset_class, name, symbol, shares, price, amount, fee, tax, … , importiert_am | Rohdaten aus dem Trade-Republic-Export, eindeutig über transaction_id |
| `depot_positionen` | isin, name, art, anzahl, einstand, dividenden_gesamt, erster_kauf | Abgeleitet: offene Positionen (bei jedem Import neu berechnet) |
| `depot_dividenden` | datum, isin, name, brutto, steuer, netto | Abgeleitet: jede Ausschüttung. Ersetzt `dividenden` und `dividenden_monat` als Quelle |
| `einstellungen` | schluessel, wert | Vom Nutzer pflegbar über die Einstellungen-Seite (Name, Kinder, Push-Kanal, Schwellenwerte) |
| `meta` | schluessel, wert | Schema-Version, Herkunft, Depot-Kennzahlen (`tr_einstand`, `tr_guthaben`, `tr_letzter_import` …) |

Datumsformat: `yyyy-MM-dd`, Monate `yyyy-MM`. Beträge in Euro als Zahl.
