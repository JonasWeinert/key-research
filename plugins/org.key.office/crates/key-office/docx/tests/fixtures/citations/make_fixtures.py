#!/usr/bin/env python3
"""Builds the synthetic citation fixtures for `tests/citations_corpus.rs`.

Every document here is written from the managers' published field formats (ECMA-376 for the
package); none comes from a real user's file. Run from anywhere:

    python3 crates/key-host/tests/fixtures/citations/make_fixtures.py

The zips are deterministic (fixed timestamps, sorted entries), so re-running changes nothing
unless this script changed.
"""

import base64
import json
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = (
    f'xmlns:w="{W}" xmlns:r="{R}" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" '
    'mc:Ignorable="w14"'
)
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT_MAIN = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


# ── Runs ─────────────────────────────────────────────────────────────────────


def t(s, rpr=""):
    rp = f"<w:rPr>{rpr}</w:rPr>" if rpr else ""
    return f'<w:r>{rp}<w:t xml:space="preserve">{esc(s)}</w:t></w:r>'


def ti(s):
    return t(s, "<w:i/>")


def tb(s):
    return t(s, "<w:b/>")


def fld(kind, data=None):
    if data is not None:
        return f'<w:r><w:fldChar w:fldCharType="{kind}"><w:fldData xml:space="preserve">{data}</w:fldData></w:fldChar></w:r>'
    return f'<w:r><w:fldChar w:fldCharType="{kind}"/></w:r>'


def instr(code, chunk=180):
    """A field code split over several instrText runs, as Word writes long codes."""
    parts = [code[i : i + chunk] for i in range(0, len(code), chunk)] or [""]
    return "".join(f'<w:r><w:instrText xml:space="preserve">{esc(p)}</w:instrText></w:r>' for p in parts)


def field(code, result_runs, data=None):
    return fld("begin", data) + instr(code) + fld("separate") + result_runs + fld("end")


def p(*runs, style=None):
    ppr = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f"<w:p>{ppr}{''.join(runs)}</w:p>"


# ── Citation fields ──────────────────────────────────────────────────────────

DOE = {"id": 7, "type": "article-journal", "title": "Kilns and Their Fires", "author": [{"family": "Doe", "given": "Jane"}], "issued": {"date-parts": [["2020"]]}, "container-title": "Journal of Ceramics"}
ROE = {"id": 8, "type": "book", "title": "Glazes", "author": [{"family": "Roe", "given": "Rick"}], "issued": {"date-parts": [["2019"]]}, "publisher": "Clay Press"}


def zotero_code(cid, items, text, note=0):
    j = {
        "citationID": cid,
        "properties": {"formattedCitation": text, "plainCitation": text, "noteIndex": note},
        "citationItems": items,
        "schema": "https://github.com/citation-style-language/schema/raw/master/csl-citation.json",
    }
    return " ADDIN ZOTERO_ITEM CSL_CITATION " + json.dumps(j, separators=(",", ":")) + " "


def z_item(d, key, **extra):
    return {"id": d["id"], "uris": [f"http://zotero.org/users/local/AbCdEf/items/{key}"], "itemData": d, **extra}


def zotero_cite(cid="z1", note=0):
    code = zotero_code(cid, [z_item(DOE, "ABCD1234", locator="12", label="page")], "(Doe, 2020, p. 12)", note)
    # The result split over runs with mixed formatting, as Zotero writes styled citations.
    return field(code, t("(Doe, ") + ti("2020") + t(", p. 12)"))


def zotero_cite2(cid="z2", note=0):
    code = zotero_code(cid, [z_item(DOE, "ABCD1234"), z_item(ROE, "EFGH5678", prefix="see ")], "(Doe, 2020; see Roe, 2019)", note)
    return field(code, t("(Doe, 2020; see Roe, 2019)"))


ZOTERO_BIBL = ' ADDIN ZOTERO_BIBL {"uncited":[],"omitted":[],"custom":[]} CSL_BIBLIOGRAPHY '


def zotero_bibl():
    return [
        fld("begin") + instr(ZOTERO_BIBL) + fld("separate") + t("Doe, J. (2020). ") + ti("Kilns and Their Fires") + t("."),
        t("Roe, R. (2019). ") + ti("Glazes") + t(". Clay Press.") + fld("end"),
    ]


def zotero_prefs(note_type=0, field_type="Field"):
    data = (
        f'<data data-version="3" zotero-version="7.0"><session id="SeSsIoN1"/>'
        f'<style id="http://www.zotero.org/styles/apa" locale="en-US" hasBibliography="1" bibliographyStyleHasBeenSet="1"/>'
        f'<prefs><pref name="fieldType" value="{field_type}"/><pref name="noteType" value="{note_type}"/></prefs></data>'
    )
    # Zotero splits the preferences over properties of at most 255 characters.
    chunks = [data[i : i + 240] for i in range(0, len(data), 240)]
    return {f"ZOTERO_PREF_{i + 1}": c for i, c in enumerate(chunks)}


def mendeley_desktop_cite():
    j = {
        "citationItems": [{"id": "ITEM-1", "itemData": {**DOE, "id": "ITEM-1"}, "uris": ["http://www.mendeley.com/documents/?uuid=1b2c3d4e-0000-4000-8000-000000000001"]}],
        "mendeley": {"formattedCitation": "(Doe, 2020)", "plainTextFormattedCitation": "(Doe, 2020)", "previouslyFormattedCitation": "(Doe, 2020)"},
        "properties": {"noteIndex": 0},
        "schema": "https://github.com/citation-style-language/schema/raw/master/csl-citation.json",
    }
    return field(" ADDIN CSL_CITATION " + json.dumps(j, separators=(",", ":")) + " ", t("(Doe, 2020)"))


def mendeley_desktop_bibl():
    return field(" ADDIN Mendeley Bibliography CSL_BIBLIOGRAPHY ", t("Doe, J. (2020). Kilns and Their Fires. Journal of Ceramics."))


def mendeley_cite_sdt(sid=-1209876543):
    j = {
        "citationID": "MENDELEY_CITATION_5e6f7a8b-0000-4000-8000-000000000002",
        "properties": {"noteIndex": 0},
        "isEdited": False,
        "manualOverride": {"isManuallyOverridden": False, "citeprocText": "(Roe, 2019)", "manualOverrideText": ""},
        "citationTag": "MENDELEY_CITATION_v3_",
        "citationItems": [{"id": "9a8b7c6d-0000-4000-8000-000000000003", "itemData": {**ROE, "id": "9a8b7c6d-0000-4000-8000-000000000003"}, "isTemporary": False}],
    }
    tag = "MENDELEY_CITATION_v3_" + base64.b64encode(json.dumps(j, separators=(",", ":")).encode()).decode()
    return (
        f'<w:sdt><w:sdtPr><w:rPr><w:color w:val="000000"/></w:rPr><w:tag w:val="{tag}"/><w:id w:val="{sid}"/></w:sdtPr>'
        f"<w:sdtContent>{t('(Roe, ')}{t('2019)', '<w:color w:val=\"000000\"/>')}</w:sdtContent></w:sdt>"
    )


# A real-size Mendeley Cite citation: three works with their abstracts, keywords and identifiers,
# as Mendeley Reference Manager embeds them (its tag runs to several kilobytes, far past the 1024
# characters the engine keeps of a tag).
LONG_ABSTRACT = (
    "Wood-fired kilns reach their highest temperatures unevenly: the firebox side runs hotter than the flue side, and ash "
    "deposits glaze the shoulders of pots nearest the fire. We logged thermocouple readings at twelve positions over "
    "forty firings of an anagama kiln and modelled the gradient as a function of stoking interval, fuel moisture and "
    "damper position. Short stoking intervals flattened the gradient by a third; damp fuel steepened it. We discuss "
    "what potters can control and what the kiln decides for them."
)


def mendeley_long_item(n, family, given, year, title, journal, doi):
    uid = f"9a8b7c6d-0000-4000-8000-00000000{n:04d}"
    data = {
        "id": uid,
        "type": "article-journal",
        "title": title,
        "author": [{"family": family, "given": given, "parse-names": False, "dropping-particle": "", "non-dropping-particle": ""},
                   {"family": "Okafor", "given": "Chidi", "parse-names": False, "dropping-particle": "", "non-dropping-particle": ""}],
        "container-title": journal,
        "container-title-short": journal.split()[0],
        "DOI": doi,
        "ISSN": "1234-5678",
        "URL": f"https://doi.org/{doi}",
        "issued": {"date-parts": [[year]]},
        "page": "112-131",
        "abstract": LONG_ABSTRACT,
        "publisher": "Clay Press",
        "volume": "41",
        "issue": "2",
        "keyword": "kilns, firing, ash glaze, temperature gradient",
    }
    return {"id": uid, "itemData": data, "isTemporary": False, "locator": "12" if n == 1 else None}


def mendeley_cite_long_sdt(sid=-1209876999):
    items = [
        mendeley_long_item(1, "Doe", "Jane", 2020, "Kilns and Their Fires: Temperature Gradients in Wood-Fired Anagama Kilns", "Journal of Ceramics", "10.1234/kilns.2020.12"),
        mendeley_long_item(2, "Roe", "Rick", 2019, "Glazes in the Ash Path", "Ceramics Monthly Review", "10.1234/glazes.2019.7"),
        mendeley_long_item(3, "Poe", "Paula", 2018, "Wheels, Stoking and the Rhythm of a Firing", "Studio Pottery Quarterly", "10.1234/wheels.2018.3"),
    ]
    for i in items:
        if i["locator"] is None:
            del i["locator"]
    j = {
        "citationID": "MENDELEY_CITATION_5e6f7a8b-0000-4000-8000-000000000099",
        "properties": {"noteIndex": 0},
        "isEdited": False,
        "manualOverride": {"isManuallyOverridden": False, "citeprocText": "(Doe &#38; Okafor, 2020, p. 12; Poe &#38; Okafor, 2018; Roe &#38; Okafor, 2019)", "manualOverrideText": ""},
        "citationTag": "MENDELEY_CITATION_v3_",
        "citationItems": items,
    }
    tag = "MENDELEY_CITATION_v3_" + base64.b64encode(json.dumps(j, separators=(",", ":")).encode()).decode()
    assert len(tag) > 4000, len(tag)
    return (
        f'<w:sdt><w:sdtPr><w:rPr><w:color w:val="000000"/></w:rPr><w:tag w:val="{tag}"/><w:id w:val="{sid}"/></w:sdtPr>'
        f"<w:sdtContent>{t('(Doe & Okafor, 2020, p. 12; Poe & Okafor, 2018; Roe & Okafor, 2019)', '<w:color w:val=\"000000\"/>')}</w:sdtContent></w:sdt>"
    )


def mendeley_cite_bibl():
    return (
        '<w:sdt><w:sdtPr><w:tag w:val="MENDELEY_BIBLIOGRAPHY"/><w:id w:val="-77001"/></w:sdtPr><w:sdtContent>'
        + p(t("Roe, R. (2019). Glazes. Clay Press."))
        + "</w:sdtContent></w:sdt>"
    )


def endnote_xml(rec, author, year, title, journal, pages=None):
    pg = f"<Pages>{pages}</Pages>" if pages else ""
    return (
        f"<EndNote><Cite><Author>{author}</Author><Year>{year}</Year><RecNum>{rec}</RecNum>{pg}"
        f"<DisplayText>({author}, {year})</DisplayText><record><rec-number>{rec}</rec-number>"
        f'<foreign-keys><key app="EN" db-id="xv2pqsdf0trp">{rec}</key></foreign-keys><ref-type name="Journal Article">17</ref-type>'
        f"<contributors><authors><author>{author}, J.</author></authors></contributors>"
        f"<titles><title>{title}</title><secondary-title>{journal}</secondary-title></titles>"
        f"<dates><year>{year}</year></dates><isbn>1234-5678</isbn><accession-num>3141{rec}</accession-num>"
        f"<electronic-resource-num>10.1234/rec.{rec}</electronic-resource-num><remote-database-provider>NLM</remote-database-provider></record></Cite></EndNote>"
    )


def endnote_inline():
    return field(" ADDIN EN.CITE " + endnote_xml(12, "Doe", 2020, "Kilns and Their Fires", "Journal of Ceramics", "12") + " ", t("(Doe, 2020)"))


def endnote_unformatted():
    # A citation field with no result at all, as EndNote leaves some (after a note mark, say).
    return fld("begin") + instr(" ADDIN EN.CITE " + endnote_xml(14, "Poe", 2018, "Wheels", "Pottery Today") + " ") + fld("end")


def endnote_flddata():
    data = base64.b64encode(endnote_xml(13, "Roe", 2019, "Glazes", "Clay Monthly").encode()).decode()
    # EndNote keeps long citations out of the field code: base64 in w:fldData of the field and of a
    # nested EN.CITE.DATA field (no result).
    return (
        fld("begin", data)
        + instr(" ADDIN EN.CITE ")
        + fld("begin", data)
        + instr(" ADDIN EN.CITE.DATA ")
        + fld("end")
        + fld("separate")
        + t("(Roe, ")
        + ti("2019")
        + t(")")
        + fld("end")
    )


def endnote_reflist():
    return [
        fld("begin") + instr(" ADDIN EN.REFLIST ") + fld("separate") + t("Doe, J. 2020. Kilns and Their Fires. Journal of Ceramics."),
        t("Roe, J. 2019. Glazes. Clay Monthly.") + fld("end"),
    ]


def citavi_sdt():
    uid = "3f2a1b0c-0000-4000-8000-000000000004"
    j = {
        "$id": "1",
        "$type": "SwissAcademic.Citavi.Citations.WordPlaceholder, SwissAcademic.Citavi",
        "Entries": [
            {
                "$id": "2",
                "Id": "7c6b5a49-0000-4000-8000-000000000005",
                "RangeLength": 11,
                "ReferenceId": "aa11bb22-0000-4000-8000-000000000006",
                "PageRange": {"$id": "3", "OriginalString": "12"},
                "Reference": {"$id": "4", "ReferenceType": "JournalArticle", "Title": "Kilns and Their Fires", "Year": "2020", "Authors": [{"$id": "5", "FirstName": "Jane", "LastName": "Doe"}], "Periodical": {"$id": "6", "Name": "Journal of Ceramics"}},
            }
        ],
        "Text": "(Doe 2020)",
        "WAIVersion": "6.17.0.0",
    }
    code = " ADDIN CitaviPlaceholder{" + base64.b64encode(json.dumps(j, separators=(",", ":")).encode()).decode() + "}"
    return (
        f'<w:sdt><w:sdtPr><w:alias w:val="To edit, see citavi.com/edit"/><w:tag w:val="CitaviPlaceholder#{uid}"/><w:id w:val="-1544999"/></w:sdtPr>'
        f"<w:sdtContent>{field(code, t('(Doe 2020)'))}</w:sdtContent></w:sdt>"
    )


def papers_cite():
    # Papers 2/3, in the form real documents carry.
    xml = (
        "<citation><uuid>614BA154-0000-4000-8000-000000000101</uuid><priority>0</priority><publications><publication>"
        "<uuid>AA07F8EE-0000-4000-8000-000000000102</uuid><volume>49</volume><doi>10.1234/kilns.2020.12</doi><startpage>41</startpage>"
        "<publication_date>99202004001200000000220000</publication_date><citekey>Doe:2020kf</citekey><type>400</type><title>Kilns and Their Fires</title>"
        "<number>4</number><subtype>400</subtype><endpage>46</endpage><bundle><publication><publisher>Clay Press</publisher><title>Journal of Ceramics</title>"
        "<type>-100</type><subtype>-100</subtype><uuid>F23FBD16-0000-4000-8000-000000000103</uuid></publication></bundle>"
        "<authors><author><firstName>Jane</firstName><lastName>Doe</lastName></author></authors></publication></publications><cites></cites></citation>"
    )
    return field(" ADDIN PAPERS2_CITATIONS " + xml, t("(Doe 2020)"))


def paperpile_cite():
    # Paperpile's Word add-in, in the form real documents carry.
    code = (
        " ADDIN paperpile_citation <clusterId>Q427E477A857X578</clusterId><version>0.6.12</version><metadata><citation>"
        "<id>33854c85-0000-4000-8000-000000000201</id><no_author/><prefix/><suffix/><locator>2</locator><locator_label>page</locator_label>"
        "</citation></metadata> \\* MERGEFORMAT "
    )
    return field(code, t("(Doe, 2020: 2)"))


def refworks_cite():
    # RefWorks Write-N-Cite: named only (its payload's exact form isn't confirmed); illustrative content.
    return field(" ADDIN RW.CITE{{12 Doe 2020}} ", t("(Doe 2020)"))


def generic_csl_cite():
    # An unknown tool writing CSL citation JSON under its own name.
    j = {"citationID": "g1", "citationItems": [{"id": "acme-7", "itemData": {**DOE, "id": "acme-7", "DOI": "10.1234/kilns.2020.12"}, "locator": "3"}], "properties": {"noteIndex": 0}}
    return field(" ADDIN ACME_CSL_CITATION " + json.dumps(j, separators=(",", ":")) + " ", t("(Doe 2020, 3)"))


def citavi5_cite():
    # Citavi 5: ADDIN CITAVI.PLACEHOLDER <uuid> <base64 of the placeholder XML>, as real documents carry.
    uid = "3e696cbe-0000-4000-8000-000000000301"
    xml = (
        "<Placeholder>\r\n  <AddInVersion>5.7.0.0</AddInVersion>\r\n  <Id>" + uid + "</Id>\r\n  <Entries>\r\n    <Entry>\r\n"
        "      <Id>5a03eb9a-0000-4000-8000-000000000302</Id>\r\n"
        "      <PageRange><![CDATA[<sp>\r\n  <n>12</n>\r\n  <in>true</in>\r\n  <os>12</os>\r\n  <ps>12</ps>\r\n</sp>\r\n<os>12</os>]]></PageRange>\r\n"
        "      <StartPage>12</StartPage>\r\n      <ReferenceId>6064b2b0-0000-4000-8000-000000000303</ReferenceId>\r\n"
        "      <Reference>\r\n        <ReferenceTypeId>JournalArticle</ReferenceTypeId>\r\n"
        "        <Authors>\r\n          <Person>\r\n            <FirstName>Jane</FirstName>\r\n            <LastName>Doe</LastName>\r\n          </Person>\r\n        </Authors>\r\n"
        "        <Doi>10.1234/kilns.2020.12</Doi>\r\n        <Id>6064b2b0-0000-4000-8000-000000000303</Id>\r\n"
        "        <Periodical><Name>Journal of Ceramics</Name></Periodical>\r\n        <Title>Kilns and Their Fires</Title>\r\n        <Year>2020</Year>\r\n"
        "      </Reference>\r\n    </Entry>\r\n  </Entries>\r\n  <Text>(Doe 2020: 12)</Text>\r\n</Placeholder>"
    )
    code = " ADDIN CITAVI.PLACEHOLDER " + uid + " " + base64.b64encode(xml.encode()).decode() + " "
    return field(code, t("(Doe 2020: 12)"))


def citavi_bibl():
    return (
        '<w:sdt><w:sdtPr><w:tag w:val="CitaviBibliography"/><w:id w:val="-1544998"/></w:sdtPr><w:sdtContent>'
        + field(" ADDIN CitaviBibliography ", t("Doe, Jane (2020): Kilns and Their Fires. In: Journal of Ceramics."))
        + "</w:sdtContent></w:sdt>"
    )


def word_cite(tag="Doe20", page=None, extra=None):
    code = f" CITATION {tag} \\l 1033 "
    if page:
        code += f"\\p {page} "
    if extra:
        code += f"\\m {extra} "
    shown = "(Doe, 2020" + (f", p. {page}" if page else "") + ("; Roe, 2019" if extra else "") + ")"
    return field(code, t(shown))


def word_bibl():
    return [fld("begin") + instr(" BIBLIOGRAPHY ") + fld("separate") + t("Doe, J., 2020. Kilns and Their Fires."), t("Roe, R., 2019. Glazes.") + fld("end")]


WORD_SOURCES = (
    '<?xml version="1.0" standalone="yes"?>\n'
    '<b:Sources SelectedStyle="\\APASixthEditionOfficeOnline.xsl" StyleName="APA" Version="6" xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography" xmlns="http://schemas.openxmlformats.org/officeDocument/2006/bibliography">'
    "<b:Source><b:Tag>Doe20</b:Tag><b:SourceType>JournalArticle</b:SourceType><b:Guid>{11111111-2222-3333-4444-555555555555}</b:Guid>"
    "<b:Title>Kilns and Their Fires</b:Title><b:Year>2020</b:Year><b:JournalName>Journal of Ceramics</b:JournalName>"
    "<b:Author><b:Author><b:NameList><b:Person><b:Last>Doe</b:Last><b:First>Jane</b:First></b:Person></b:NameList></b:Author></b:Author><b:RefOrder>1</b:RefOrder></b:Source>"
    "<b:Source><b:Tag>Roe19</b:Tag><b:SourceType>Book</b:SourceType><b:Guid>{66666666-7777-8888-9999-000000000000}</b:Guid>"
    "<b:Title>Glazes</b:Title><b:Year>2019</b:Year><b:Publisher>Clay Press</b:Publisher>"
    "<b:Author><b:Author><b:NameList><b:Person><b:Last>Roe</b:Last><b:First>Rick</b:First></b:Person></b:NameList></b:Author></b:Author><b:RefOrder>2</b:RefOrder></b:Source>"
    "</b:Sources>"
)
WORD_SOURCES_PROPS = (
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
    '<ds:datastoreItem ds:itemID="{A1B2C3D4-0000-4000-8000-00000000AB01}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml">'
    '<ds:schemaRefs><ds:schemaRef ds:uri="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"/></ds:schemaRefs></ds:datastoreItem>'
)

KEY_A = "key://source/src-doe?cite=%5B%7B%22id%22%3A%22src-doe%22%2C%22locator%22%3A%2212%22%7D%5D"
KEY_B = "key://source/src-roe"


def key_hyperlink(rid):
    # Split over runs with mixed formatting.
    return f'<w:hyperlink r:id="{rid}" w:history="1">{t("(Doe, ")}{ti("2020")}{tb(", p. 12")}{t(")")}</w:hyperlink>'


def key_field_link():
    return field(f' HYPERLINK "{KEY_B}" ', t("(Roe, ") + ti("2019") + t(")"))


# ── Packages ─────────────────────────────────────────────────────────────────

STYLES = (
    f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="{W}">'
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>'
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="Bibliography"><w:name w:val="Bibliography"/><w:basedOn w:val="Normal"/></w:style>'
    '<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/></w:style>'
    '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>'
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>'
    "</w:styles>"
)
SETTINGS = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="{W}"><w:defaultTabStop w:val="720"/><w:compat/></w:settings>'
CORE = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" '
    'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    "<dc:title>Citation fixture</dc:title><dc:creator>key-docx tests</dc:creator></cp:coreProperties>"
)


def custom_props(props):
    out = []
    for i, (name, value) in enumerate(props.items()):
        out.append(f'<property fmtid="{{D5CDD505-2E9C-101B-9397-08002B2CF9AE}}" pid="{i + 2}" name="{esc(name)}"><vt:lpwstr>{esc(value)}</vt:lpwstr></property>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
        + "".join(out)
        + "</Properties>"
    )


def footnotes_xml(notes):
    sep = (
        '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>'
        '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
    )
    body = "".join(
        f'<w:footnote w:id="{i}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>{t(" ")}{runs}</w:p></w:footnote>'
        for i, runs in notes
    )
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:footnotes {NS}>{sep}{body}</w:footnotes>'


def fn_ref(i):
    return f'<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="{i}"/></w:r>'


def text_box(inner):
    return (
        '<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="2" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">'
        '<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH>'
        '<wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="2743200" cy="914400"/>'
        '<wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="10" name="Text Box 10"/><wp:cNvGraphicFramePr/>'
        '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>'
        '<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="2743200" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        '<a:ln w="6350"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></wps:spPr>'
        f"<wps:txbx><w:txbxContent>{inner}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>"
    )


def build(name, body, *, footnotes=None, header=None, custom=None, sources=False, links=None, key_data=False):
    rels = [("rIdStyles", f"{REL}/styles", "styles.xml", None), ("rIdSettings", f"{REL}/settings", "settings.xml", None)]
    overrides = {
        "/word/document.xml": CT_MAIN,
        "/word/styles.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml",
        "/word/settings.xml": "application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml",
        "/docProps/core.xml": "application/vnd.openxmlformats-package.core-properties+xml",
    }
    files = {"word/styles.xml": STYLES, "word/settings.xml": SETTINGS, "docProps/core.xml": CORE}
    sect = ""
    if footnotes is not None:
        rels.append(("rIdFoot", f"{REL}/footnotes", "footnotes.xml", None))
        files["word/footnotes.xml"] = footnotes_xml(footnotes)
        overrides["/word/footnotes.xml"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"
    if header is not None:
        rels.append(("rIdHead", f"{REL}/header", "header1.xml", None))
        files["word/header1.xml"] = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr {NS}>{header}</w:hdr>'
        overrides["/word/header1.xml"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"
        sect = '<w:headerReference w:type="default" r:id="rIdHead"/>'
    for rid, target in (links or {}).items():
        rels.append((rid, f"{REL}/hyperlink", target, "External"))
    root_rels = [
        ("rId1", f"{REL}/officeDocument", "word/document.xml"),
        ("rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"),
    ]
    if custom:
        files["docProps/custom.xml"] = custom_props(custom)
        overrides["/docProps/custom.xml"] = "application/vnd.openxmlformats-officedocument.custom-properties+xml"
        root_rels.append(("rId3", f"{REL}/custom-properties", "docProps/custom.xml"))
    if sources:
        files["customXml/item1.xml"] = WORD_SOURCES
        files["customXml/itemProps1.xml"] = WORD_SOURCES_PROPS
        files["customXml/_rels/item1.xml.rels"] = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{REL}/customXmlProps" Target="itemProps1.xml"/></Relationships>'
        )
        overrides["/customXml/itemProps1.xml"] = "application/vnd.openxmlformats-officedocument.customXmlProperties+xml"
        rels.append(("rIdSrc", f"{REL}/customXml", "../customXml/item1.xml", None))
    if key_data:
        data = {"style": "apa", "locale": "en-US", "items": [{"id": "src-doe", "type": "article-journal", "title": "Kilns and Their Fires"}]}
        files["customXml/item2.xml"] = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<keyCitations xmlns="urn:key:citations:1"><data>'
            + esc(json.dumps(data, separators=(",", ":"))).replace("&quot;", '"')
            + "</data></keyCitations>"
        )
        rels.append(("rIdKey", f"{REL}/customXml", "../customXml/item2.xml", None))
    sect_pr = f'<w:sectPr>{sect}<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
    files["word/document.xml"] = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document {NS}><w:body>{body}{sect_pr}</w:body></w:document>'

    def rels_xml(rs):
        out = []
        for r in rs:
            mode = f' TargetMode="{r[3]}"' if len(r) > 3 and r[3] else ""
            out.append(f'<Relationship Id="{r[0]}" Type="{r[1]}" Target="{esc(r[2])}"{mode}/>')
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(out) + "</Relationships>"

    files["word/_rels/document.xml.rels"] = rels_xml(rels)
    files["_rels/.rels"] = rels_xml(root_rels)
    ct = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        + "".join(f'<Override PartName="{k}" ContentType="{v}"/>' for k, v in sorted(overrides.items()))
        + "</Types>"
    )
    files["[Content_Types].xml"] = ct
    path = os.path.join(HERE, name + ".docx")
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for k in ["[Content_Types].xml"] + sorted(k for k in files if k != "[Content_Types].xml"):
            info = zipfile.ZipInfo(k, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, files[k].encode("utf-8"))


def main():
    build("blank", p())
    build(
        "zotero-intext",
        p(t("Kilns fire clay "), zotero_cite("z1"), t(" and glazes melt "), zotero_cite2("z2"), t("."))
        + p(t("References"))
        + "".join(p(r, style="Bibliography") for r in zotero_bibl()),
        custom=zotero_prefs(),
    )
    build(
        "zotero-notes",
        p(t("Kilns fire clay."), fn_ref(1), t(" Glazes melt."), fn_ref(2)),
        footnotes=[(1, zotero_cite("zn1", note=1)), (2, t("Compare ") + zotero_cite2("zn2", note=2) + t("."))],
        custom=zotero_prefs(note_type=1),
    )
    # Zotero's bookmarks mode: the text in a bookmark, the field code in document properties.
    code = zotero_code("zb1", [z_item(DOE, "ABCD1234")], "(Doe, 2020)")[len(" ADDIN ") :].strip()
    props = zotero_prefs(field_type="Bookmark")
    chunks = [code[i : i + 255] for i in range(0, len(code), 255)]
    for i, c in enumerate(chunks):
        props[f"ZOTERO_BREF_q7Rk2Lm9X_{i + 1}"] = c
    build(
        "zotero-bookmarks",
        p(t("Kilns fire clay "), '<w:bookmarkStart w:id="1" w:name="ZOTERO_BREF_q7Rk2Lm9X"/>', t("(Doe, 2020)"), '<w:bookmarkEnd w:id="1"/>', t(".")),
        custom=props,
    )
    build(
        "mendeley-desktop",
        p(t("Kilns fire clay "), mendeley_desktop_cite(), t(".")) + p(mendeley_desktop_bibl(), style="Bibliography"),
        custom={"Mendeley Document_1": "True", "Mendeley Citation Style_1": "http://www.zotero.org/styles/apa"},
    )
    build(
        "mendeley-cite-long",
        p(t("Kilns fire unevenly "), mendeley_cite_long_sdt(), t(", and "), mendeley_cite_sdt(), t(" says why."))
        + mendeley_cite_bibl(),
        custom={"MENDELEY_CITATION_STYLE": "https://www.zotero.org/styles/apa"},
    )
    build(
        "mendeley-cite",
        p(t("Glazes melt "), mendeley_cite_sdt(), t(".")) + mendeley_cite_bibl(),
        custom={"MENDELEY_CITATION_STYLE": "https://www.zotero.org/styles/apa"},
    )
    build(
        "endnote-inline",
        p(t("Kilns fire clay "), endnote_inline(), t(". Wheels turn."), endnote_unformatted()) + "".join(p(r) for r in endnote_reflist()),
    )
    build(
        "endnote-flddata",
        p(t("Glazes melt "), endnote_flddata(), t(".")) + "".join(p(r) for r in endnote_reflist()),
    )
    build("citavi", p(t("Kilns fire clay "), citavi_sdt(), t(".")) + p(citavi_bibl(), style="Bibliography"))
    build(
        "word-citations",
        p(t("Kilns fire clay "), word_cite("Doe20", page="12"), t(" and glazes "), word_cite("Doe20", extra="Roe19"), t("."))
        + "".join(p(r, style="Bibliography") for r in word_bibl()),
        sources=True,
    )
    build(
        "key-citations",
        p(t("Kilns fire clay "), key_hyperlink("rIdK1"), t(" and glazes melt "), key_field_link(), t(".")),
        links={"rIdK1": KEY_A},
        key_data=True,
    )
    cell = lambda inner: f'<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>{inner}</w:tc>'
    table = (
        '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>'
        f"<w:tr>{cell(p(t('Kilns')))}{cell(p(t('See '), zotero_cite('zt1')))}</w:tr></w:tbl>"
    )
    build(
        "placements",
        p(t("Body "), zotero_cite("zp0"), t("."), fn_ref(1))
        + table
        + p(t("Shape: "), text_box(p(t("Boxed "), zotero_cite2("zx1")))),
        footnotes=[(1, zotero_cite("zf1", note=1))],
        header=p(t("Header "), zotero_cite2("zh1")),
        custom=zotero_prefs(),
    )
    # A tracked insertion and deletion inside a citation's result.
    code = zotero_code("zr1", [z_item(DOE, "ABCD1234")], "(Doe, 2020)")
    rev = (
        fld("begin") + instr(code) + fld("separate") + t("(Doe")
        + '<w:del w:id="91" w:author="Reviewer" w:date="2026-01-02T00:00:00Z"><w:r><w:delText>, 2019</w:delText></w:r></w:del>'
        + '<w:ins w:id="92" w:author="Reviewer" w:date="2026-01-02T00:00:00Z"><w:r><w:t>, 2020</w:t></w:r></w:ins>'
        + t(")") + fld("end")
    )
    build("tracked", p(t("Kilns fire clay "), rev, t(".")), custom=zotero_prefs())
    build(
        "mixed",
        p(t("Zotero "), zotero_cite("zm1"), t("; Mendeley "), mendeley_desktop_cite(), t("; Mendeley Cite "), mendeley_cite_sdt(-1209000001), t("."))
        + p(t("EndNote "), endnote_inline(), t(" and "), endnote_flddata(), t("; Citavi "), citavi_sdt(), t("."))
        + p(t("Word "), word_cite("Roe19"), t("; Key "), key_hyperlink("rIdK1"), t("."))
        + p(t("Papers "), papers_cite(), t("; Paperpile "), paperpile_cite(), t("; RefWorks "), refworks_cite(), t("; other "), generic_csl_cite(), t("; Citavi 5 "), citavi5_cite(), t("."))
        + "".join(p(r, style="Bibliography") for r in zotero_bibl()),
        custom=zotero_prefs(),
        sources=True,
        links={"rIdK1": KEY_A},
    )


    build("papers", p(t("Kilns fire clay "), papers_cite(), t(".")))
    build("paperpile", p(t("Kilns fire clay "), paperpile_cite(), t(".")) + p(field(" ADDIN paperpile_bibliography ", t("Doe, J. (2020). Kilns."))))
    build("refworks", p(t("Kilns fire clay "), refworks_cite(), t(".")))
    build("csl-generic", p(t("Kilns fire clay "), generic_csl_cite(), t(".")))
    build("citavi5", p(t("Kilns fire clay "), citavi5_cite(), t(".")))


if __name__ == "__main__":
    main()
