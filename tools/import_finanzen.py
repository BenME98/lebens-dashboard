# Einmaliger Import: liest den xlsx-Export der Tabelle "Finanzen" und erzeugt
# Lebensdashboard-DB.xlsx (normalisierte Tabellen). Aufruf:
#   python3 tools/import_finanzen.py Finanzen.xlsx Lebensdashboard-DB.xlsx
# Benötigt: pip install openpyxl
import sys, openpyxl, datetime
src=openpyxl.load_workbook(sys.argv[1],data_only=True)
out=openpyxl.Workbook(); out.remove(out.active)
def sheet(name, header, rows):
    ws=out.create_sheet(name); ws.append(header)
    for r in rows: ws.append(r)
    ws.freeze_panes="A2"
    for c in ws[1]: c.font=openpyxl.styles.Font(bold=True)
sheet("buchungen",["id","datum","typ","betrag","kategorie","unterkategorie","konto","notiz","vertrag_id","erstellt_am"],[])
V=[("v01","Miete","Wohnen & Fixkosten",650),("v02","Kredit Hanseatic","Wohnen & Fixkosten",345),("v03","Strom","Wohnen & Fixkosten",84),("v04","Friseur","Wohnen & Fixkosten",40),("v05","Internet","Wohnen & Fixkosten",27.9),("v06","GEZ","Wohnen & Fixkosten",18),
("v07","Aspria","Abos & Mitgliedschaften",129),("v08","Volleyball","Abos & Mitgliedschaften",30),("v09","Garage","Abos & Mitgliedschaften",19),("v10","Handy","Abos & Mitgliedschaften",12.99),("v11","N26","Abos & Mitgliedschaften",5),("v12","YouTube","Abos & Mitgliedschaften",4.6),("v13","Spotify","Abos & Mitgliedschaften",3.66),("v14","Motorradsteuer","Abos & Mitgliedschaften",3.59),("v15","Apple iCloud","Abos & Mitgliedschaften",2.99),("v16","Real Debrid","Abos & Mitgliedschaften",2.66),("v17","Goneo","Abos & Mitgliedschaften",0.89),
("v18","Rechtsschutz (Roland)","Versicherungen",18.75),("v19","Zahnzusatz (Allianz)","Versicherungen",12.94),("v20","KFZ (HUK24)","Versicherungen",5.8),("v21","Unfall (VHV)","Versicherungen",6.14),("v22","Hausrat (Adam Riese)","Versicherungen",4.3),("v23","Privathaftpflicht (AXA)","Versicherungen",3.86)]
sheet("vertraege",["id","name","gruppe","betrag_monatlich","intervall","start","ende","kuendigungsfrist","anbieter","aktiv","notiz"],
 [[i,n,g,b,"monatlich","","","","", True,""] for i,n,g,b in V]+[["v24","Berufsunfähigkeit","Versicherungen",0,"monatlich","","","","",False,"fehlt noch"]])
sheet("kategorien",["name","typ","gruppe","farbe"],[[k,"Ausgabe","Variabel",""] for k in ["Ernährung","Spaß","Reisen","Mobilität","Gesundheit","Sonstiges"]]+[[k,"Einnahme","Einnahmen",""] for k in ["Gehalt","Unterstützung","Dividende","Sonstiges"]])
sheet("budgets",["kategorie","betrag_monatlich","gueltig_ab"],[["Ernährung",400,"2026-12-01"],["Spaß",200,"2026-12-01"]])
sheet("einnahmen_plan",["name","betrag_monatlich","gueltig_ab"],[["Gehalt",3353.52,"2026-12-01"],["Unterstützung",390,"2026-12-01"],["Ø Dividende",70,"2026-12-01"]])
sheet("konten",["id","name","art","notiz"],[["k1","Girokonto","Giro",""],["k2","N26","Giro",""],["k3","Trade Republic","Depot",""],["k4","Bison","Krypto",""],["k5","Bar","Bar",""]])
ws=src["Investments"]; pos=[]
for r in range(6,36):
    t=ws.cell(r,8).value
    if not t: continue
    name=ws.cell(r,9).value; name=None if name=="#N/A" else name
    pos.append([t,name or "",ws.cell(r,10).value,ws.cell(r,13).value or "","Aktie"])
sheet("positionen",["ticker","name","anzahl","branche","art"],pos)
months=["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"]
div=[]
for yr in (2022,2023,2024):
    ws=src[f"Dividenden {yr}"]
    for r in range(8,37):
        name=ws.cell(r,1).value; tk=ws.cell(r,3).value
        if not tk: continue
        for m in range(12):
            v=ws.cell(r,11+m).value
            if isinstance(v,(int,float)) and v:
                div.append([f"{yr}-{m+1:02d}",tk,name if name!="#N/A" else "",round(v,2)])
sheet("dividenden",["monat","ticker","name","betrag_netto"],div)
ws=src["Dividenden 2025"]; dm=[]
for ci,yr in zip(range(12,17),range(2020,2025)):
    for m in range(12):
        v=ws.cell(88+m,ci).value
        dm.append([f"{yr}-{m+1:02d}",round(v or 0,2)])
sheet("dividenden_monat",["monat","betrag_netto"],dm)
ws=src["Vermögensbildung"]; vs=[]
for r in range(4,95):
    d=ws.cell(r,2).value; tot=ws.cell(r,3).value
    if tot is None: continue
    vs.append([d.strftime("%Y-%m"),tot,ws.cell(r,4).value or 0,ws.cell(r,5).value or 0,ws.cell(r,6).value or 0,ws.cell(r,7).value or 0])
sheet("vermoegen_snapshots",["monat","gesamt","bargeld","aktien","etfs","bank"],vs)
sheet("meta",["schluessel","wert"],[["schema_version",1],["quelle","Import aus Tabelle 'Finanzen' am 2026-12-12"],["hinweis","Nicht von Hand umbenennen: Blatt- und Spaltennamen sind die API des Backends"]])
out.save(sys.argv[2]); print(len(pos),len(div),len(dm),len(vs))
