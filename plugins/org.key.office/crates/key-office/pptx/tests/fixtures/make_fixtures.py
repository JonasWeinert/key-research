#!/usr/bin/env python3
"""Builds the synthetic decks the PPTX back-end's tests open (standard library only, our own
XML, deterministic): `python3 make_fixtures.py` next to them.

basic.pptx: a master with a title layout and a title-and-content layout, three slides (title,
bullets with speaker notes, a picture with alternative text and a table), and parts DeckCraft
doesn't model, which must survive a save: a graphic frame of an unknown kind (`urn:key:test`) and
an unknown extension on a slide.
"""
import os
import struct
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CT = "application/vnd.openxmlformats-officedocument.presentationml"
EMU = 12700  # per point


def png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def rels(items):
    body = "".join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{target}"/>' for i, t, target in items)
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{body}</Relationships>'


def xfrm(x, y, w, h):
    return f'<a:xfrm><a:off x="{x * EMU}" y="{y * EMU}"/><a:ext cx="{w * EMU}" cy="{h * EMU}"/></a:xfrm>'


def paras(lines):
    return "".join(f'<a:p><a:r><a:rPr lang="en-US"/><a:t>{t}</a:t></a:r></a:p>' if t else '<a:p><a:endParaRPr lang="en-US"/></a:p>' for t in lines)


def ph_shape(sid, name, ph, lines=None, box=None):
    sppr = f"<p:spPr>{xfrm(*box)}</p:spPr>" if box else "<p:spPr/>"
    body = f'<p:txBody><a:bodyPr/><a:lstStyle/>{paras(lines or [""])}</p:txBody>'
    return (f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>'
            f'<p:nvPr>{ph}</p:nvPr></p:nvSpPr>{sppr}{body}</p:sp>')


def tree(shapes):
    return ('<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
            '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
            + "".join(shapes) + "</p:spTree></p:cSld>")


CLRMAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
TITLE_PH = '<p:ph type="title"/>'
BODY_PH = '<p:ph idx="1"/>'


def theme():
    colors = [("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "1F2937"), ("lt2", "E5E7EB"), ("accent1", "2563EB"), ("accent2", "DC2626"),
              ("accent3", "16A34A"), ("accent4", "CA8A04"), ("accent5", "9333EA"), ("accent6", "0891B2"), ("hlink", "1D4ED8"), ("folHlink", "7C3AED")]
    clr = "".join(f'<a:{n}><a:srgbClr val="{v}"/></a:{n}>' for n, v in colors)
    solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    line = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'
    return (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme {NS} name="Key Test">'
            f'<a:themeElements><a:clrScheme name="Key Test">{clr}</a:clrScheme>'
            '<a:fontScheme name="Key Test"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
            '<a:minorFont><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>'
            f'<a:fmtScheme name="Key Test"><a:fillStyleLst>{solid * 3}</a:fillStyleLst><a:lnStyleLst>{line * 3}</a:lnStyleLst>'
            f'<a:effectStyleLst>{"<a:effectStyle><a:effectLst/></a:effectStyle>" * 3}</a:effectStyleLst><a:bgFillStyleLst>{solid * 3}</a:bgFillStyleLst></a:fmtScheme>'
            '</a:themeElements></a:theme>')


def master():
    shapes = [ph_shape(2, "Title Placeholder 1", TITLE_PH, ["Title"], (48, 24, 864, 90)),
              ph_shape(3, "Text Placeholder 2", '<p:ph type="body" idx="1"/>', ["Text"], (48, 130, 864, 360))]
    return (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {NS}>{tree(shapes)}{CLRMAP}'
            '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>'
            '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4000"/></a:lvl1pPr></p:titleStyle>'
            '<p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buChar char="&#8226;"/><a:defRPr sz="2400"/></a:lvl1pPr></p:bodyStyle>'
            '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>')


def layout(kind, name, shapes):
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {NS} type="{kind}" preserve="1"><p:cSld name="{name}">{tree(shapes)[len("<p:cSld>"):]}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'


def slide(shapes, ext=""):
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {NS}>{tree(shapes)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>{ext}</p:sld>'


def table(sid, cells, box):
    rows = "".join('<a:tr h="370000">' + "".join(f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>{paras([c])}</a:txBody><a:tcPr/></a:tc>' for c in row) + "</a:tr>" for row in cells)
    x, y, w, h = box
    grid = "".join(f'<a:gridCol w="{w * EMU // len(cells[0])}"/>' for _ in cells[0])
    return (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{sid}" name="Table {sid}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>'
            f'<p:xfrm><a:off x="{x * EMU}" y="{y * EMU}"/><a:ext cx="{w * EMU}" cy="{h * EMU}"/></p:xfrm>'
            f'<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>{grid}</a:tblGrid>{rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>')


UNKNOWN_FRAME = ('<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="Widget"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
                 f'<p:xfrm><a:off x="{600 * EMU}" y="{380 * EMU}"/><a:ext cx="{200 * EMU}" cy="{100 * EMU}"/></p:xfrm>'
                 '<a:graphic><a:graphicData uri="urn:key:test:widget"><kt:widget xmlns:kt="urn:key:test" kt:answer="42"><kt:part>kept as it was</kt:part></kt:widget></a:graphicData></a:graphic></p:graphicFrame>')
SLIDE_EXT = '<p:extLst><p:ext uri="{6F3C2A1B-KEY-TEST}"><kt:note xmlns:kt="urn:key:test">slide extension kept</kt:note></p:ext></p:extLst>'
BOX = ('<p:sp><p:nvSpPr><p:cNvPr id="4" name="Box"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
       f'<p:spPr>{xfrm(100, 380, 160, 80)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill></p:spPr>'
       '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Box</a:t></a:r></a:p></p:txBody></p:sp>')
PICTURE = ('<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="A red square"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>'
           '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>'
           f'<p:spPr>{xfrm(60, 150, 240, 240)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')


def notes(text):
    shapes = [ph_shape(2, "Slide Image 1", '<p:ph type="sldImg"/>'), ph_shape(3, "Notes Placeholder 2", '<p:ph type="body" idx="1"/>', [text])]
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes {NS}>{tree(shapes)}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'


def basic():
    files = {}
    over = [("/ppt/presentation.xml", f"{CT}.presentation.main+xml"), ("/ppt/slideMasters/slideMaster1.xml", f"{CT}.slideMaster+xml"),
            ("/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"),
            ("/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml")]
    over += [(f"/ppt/slideLayouts/slideLayout{i}.xml", f"{CT}.slideLayout+xml") for i in (1, 2)]
    over += [(f"/ppt/slides/slide{i}.xml", f"{CT}.slide+xml") for i in (1, 2, 3)]
    over += [("/ppt/notesSlides/notesSlide1.xml", f"{CT}.notesSlide+xml")]
    files["[Content_Types].xml"] = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                                    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                                    '<Default Extension="png" ContentType="image/png"/>' + "".join(f'<Override PartName="{p}" ContentType="{t}"/>' for p, t in over) + "</Types>")
    files["_rels/.rels"] = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                            f'<Relationship Id="rId1" Type="{REL}/officeDocument" Target="ppt/presentation.xml"/>'
                            '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')
    files["docProps/core.xml"] = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
                                  'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Synthetic Deck</dc:title></cp:coreProperties>')
    files["ppt/presentation.xml"] = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {NS}>'
                                     '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
                                     '<p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst>'
                                     '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
    files["ppt/_rels/presentation.xml.rels"] = rels([("rId1", "slideMaster", "slideMasters/slideMaster1.xml"), ("rId2", "slide", "slides/slide1.xml"),
                                                     ("rId3", "slide", "slides/slide2.xml"), ("rId4", "slide", "slides/slide3.xml"), ("rId5", "theme", "theme/theme1.xml")])
    files["ppt/theme/theme1.xml"] = theme()
    files["ppt/slideMasters/slideMaster1.xml"] = master()
    files["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = rels([("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ("rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"), ("rId3", "theme", "../theme/theme1.xml")])
    files["ppt/slideLayouts/slideLayout1.xml"] = layout("title", "Title Slide", [ph_shape(2, "Title 1", '<p:ph type="ctrTitle"/>', [""], (96, 160, 768, 120)), ph_shape(3, "Subtitle 2", '<p:ph type="subTitle" idx="1"/>', [""], (144, 300, 672, 80))])
    files["ppt/slideLayouts/slideLayout2.xml"] = layout("obj", "Title and Content", [ph_shape(2, "Title 1", TITLE_PH), ph_shape(3, "Content Placeholder 2", BODY_PH)])
    for i in (1, 2):
        files[f"ppt/slideLayouts/_rels/slideLayout{i}.xml.rels"] = rels([("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")])
    files["ppt/slides/slide1.xml"] = slide([ph_shape(2, "Title 1", '<p:ph type="ctrTitle"/>', ["Synthetic Deck"]), ph_shape(3, "Subtitle 2", '<p:ph type="subTitle" idx="1"/>', ["For the host's tests"])])
    files["ppt/slides/_rels/slide1.xml.rels"] = rels([("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml")])
    files["ppt/slides/slide2.xml"] = slide([ph_shape(2, "Title 1", TITLE_PH, ["Results"]), ph_shape(3, "Content Placeholder 2", BODY_PH, ["First point", "Second point"]), BOX, UNKNOWN_FRAME], SLIDE_EXT)
    files["ppt/slides/_rels/slide2.xml.rels"] = rels([("rId1", "slideLayout", "../slideLayouts/slideLayout2.xml"), ("rId2", "notesSlide", "../notesSlides/notesSlide1.xml")])
    files["ppt/notesSlides/notesSlide1.xml"] = notes("Speaker notes for the results")
    files["ppt/notesSlides/_rels/notesSlide1.xml.rels"] = rels([("rId1", "slide", "../slides/slide2.xml")])
    files["ppt/slides/slide3.xml"] = slide([ph_shape(2, "Title 1", TITLE_PH, ["Picture and table"]), PICTURE, table(5, [["A", "B"], ["C", "D"]], (480, 150, 400, 60))])
    files["ppt/slides/_rels/slide3.xml.rels"] = rels([("rId1", "slideLayout", "../slideLayouts/slideLayout2.xml"), ("rId2", "image", "../media/image1.png")])
    files["ppt/media/image1.png"] = png(16, 16, (220, 38, 38))
    out = os.path.join(HERE, "basic.pptx")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name in ["[Content_Types].xml"] + sorted(k for k in files if k != "[Content_Types].xml"):
            info = zipfile.ZipInfo(name, date_time=(2026, 11, 29, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            data = files[name]
            z.writestr(info, data if isinstance(data, bytes) else data.encode("utf-8"))


if __name__ == "__main__":
    basic()
