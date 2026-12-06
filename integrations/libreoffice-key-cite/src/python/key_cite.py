"""Key Cite in LibreOffice Writer: Key › Insert Citation… searches the Key library and inserts the
picked work in the document's citation format, chosen in the dialog and kept in the document: Key's
(one link per work) or Zotero's reference mark, so Zotero's LibreOffice plugin and Key both read it
(Key builds both, and reads the document's citations back to find its format); Key › Insert from Key… places a review output Key sent to LibreOffice in a section
named for it (sending it again replaces it); Key › Connect to Key… pairs the add-in, Key › Disconnect forgets the token.
The logic is key_cite_core (pythonpath/); this module is LibreOffice's half."""

import uno  # noqa: F401  (LibreOffice's bridge; present inside LibreOffice only)
from com.sun.star.awt.MessageBoxType import ERRORBOX, INFOBOX

import key_cite_core as core


def _ctx():
    return XSCRIPTCONTEXT.getComponentContext()  # noqa: F821  (given by LibreOffice's script provider)


def _desktop():
    return XSCRIPTCONTEXT.getDesktop()  # noqa: F821


def _create(name, ctx=None):
    ctx = ctx or _ctx()
    return ctx.ServiceManager.createInstanceWithContext(name, ctx)


def _message(text, kind=INFOBOX, title="Key Cite"):
    frame = _desktop().getCurrentFrame()
    window = frame.getContainerWindow() if frame else None
    toolkit = _create("com.sun.star.awt.Toolkit")
    box = toolkit.createMessageBox(window, kind, 1, title, text)
    box.execute()
    box.dispose()


def _client():
    origin = core.api_origin()
    saved = core.load_token(core.token_file())
    if not saved:
        return None
    return core.Client(origin, saved["token"], saved["workspaceId"])


def connect(*_args):
    """Key › Connect to Key…"""
    try:
        origin = core.api_origin()
        code = core.pair_code()
        _message("Key Cite asks Key for access. Check that Key shows the code %s, then allow it there.\n\nClick OK, then answer in Key." % code)
        token, workspace_id = core.pair(origin, code)
        core.save_token(core.token_file(), token, workspace_id)
        _message("Key Cite is connected to Key.")
    except core.KeyCiteError as e:
        _message(str(e), ERRORBOX)


def disconnect(*_args):
    """Key › Disconnect"""
    core.forget_token(core.token_file())
    _message("Key Cite no longer uses Key. Connect again to cite.")


def _add(model, kind, name, x, y, width, height, **props):
    control = model.createInstance("com.sun.star.awt.UnoControl%sModel" % kind)
    control.PositionX, control.PositionY, control.Width, control.Height = x, y, width, height
    for key, value in props.items():
        setattr(control, key, value)
    model.insertByName(name, control)
    return control


FORMAT_PROPERTY = "KeyCiteFormat"


def _stored_format(doc):
    """The citation format chosen for this document (a custom document property), if any."""
    props = doc.getDocumentProperties().getUserDefinedProperties()
    if props.getPropertySetInfo().hasPropertyByName(FORMAT_PROPERTY):
        return props.getPropertyValue(FORMAT_PROPERTY)
    return None


def _store_format(doc, fmt):
    props = doc.getDocumentProperties().getUserDefinedProperties()
    if props.getPropertySetInfo().hasPropertyByName(FORMAT_PROPERTY):
        props.setPropertyValue(FORMAT_PROPERTY, fmt)
    else:
        props.addProperty(FORMAT_PROPERTY, 128, fmt)  # PropertyAttribute.REMOVEABLE


def _gather(doc):
    """The document's links in order ({href, text, between?}; `between` is the text since the link
    before in the paragraph) and its reference marks' names, for Key to read its citations."""
    links = []
    paragraphs = doc.getText().createEnumeration()
    while paragraphs.hasMoreElements():
        para = paragraphs.nextElement()
        if not para.supportsService("com.sun.star.text.Paragraph"):
            continue
        between, link = None, None
        portions = para.createEnumeration()
        while portions.hasMoreElements():
            portion = portions.nextElement()
            href = portion.getPropertyValue("HyperLinkURL") if portion.getPropertySetInfo().hasPropertyByName("HyperLinkURL") else ""
            text = portion.getString()
            if href and link is not None and link["href"] == href:
                link["text"] += text
            elif href:
                link = {"href": href, "text": text}
                if between is not None:
                    link["between"] = between
                links.append(link)
                between = ""
            else:
                link = None
                if between is not None:
                    between += text
    return links, list(doc.getReferenceMarks().getElementNames())


def _document_format(doc, key):
    found = {}
    if _stored_format(doc) not in core.FORMATS:
        links, marks = _gather(doc)
        found = core.read(key, links, marks)
    return core.document_format(_stored_format(doc), found)


def _units(text):
    """The text's length as Writer counts characters (UTF-16)."""
    return len(text.encode("utf-16-le")) // 2


def _insert(doc, cited):
    """The citation at the selection: Key's links, one per work, or Zotero's reference mark."""
    view = doc.getCurrentController().getViewCursor()
    text = view.getText()
    cursor = text.createTextCursorByRange(view)
    if cited["format"] == "key":
        cursor.setString("")
        cursor.collapseToStart()
        for piece in cited["pieces"]:
            part = piece.get("text") or ""
            if not part:
                continue
            text.insertString(cursor, part, False)
            cursor.goLeft(_units(part), True)
            cursor.setPropertyValue("HyperLinkURL", piece.get("href") or "")
            cursor.collapseToEnd()
        view.gotoRange(cursor, False)
        return
    cursor.setString(cited["text"])
    mark = doc.createInstance("com.sun.star.text.ReferenceMark")
    mark.setName(cited["mark"])
    text.insertTextContent(cursor, mark, True)
    view.gotoRange(cursor.getEnd(), False)


def _pick(key, fmt):
    """The citation dialog: a search field, the results, a page and the document's citation
    format. Answers (work, page, format) or None."""
    model = _create("com.sun.star.awt.UnoControlDialogModel")
    model.Title, model.Width, model.Height = "Insert Citation", 260, 226
    _add(model, "FixedText", "searchLabel", 8, 8, 244, 10, Label="Search your library")
    _add(model, "Edit", "search", 8, 20, 190, 14)
    _add(model, "Button", "find", 202, 20, 50, 14, Label="Search", DefaultButton=True)
    _add(model, "ListBox", "results", 8, 40, 244, 100)
    _add(model, "FixedText", "pageLabel", 8, 148, 40, 10, Label="Page")
    _add(model, "Edit", "page", 44, 146, 60, 14)
    _add(model, "FixedText", "formatLabel", 8, 168, 70, 10, Label="Citation format")
    _add(model, "ListBox", "format", 80, 166, 80, 14, Dropdown=True, StringItemList=tuple(core.FORMAT_NAMES[f] for f in core.FORMATS))
    _add(model, "FixedText", "formatNote", 8, 184, 244, 10, Label=core.ENDNOTE_NOTE)
    _add(model, "Button", "insert", 146, 204, 60, 14, Label="Insert", PushButtonType=1)
    _add(model, "Button", "cancel", 210, 204, 42, 14, Label="Cancel", PushButtonType=2)
    dialog = _create("com.sun.star.awt.UnoControlDialog")
    dialog.setModel(model)
    found = []

    import unohelper
    from com.sun.star.awt import XActionListener

    class Find(unohelper.Base, XActionListener):
        def actionPerformed(self, _event):
            text = dialog.getControl("search").getText().strip()
            results = dialog.getControl("results")
            results.removeItems(0, results.getItemCount())
            found.clear()
            if not text:
                return
            try:
                found.extend(core.search(key, text))
            except core.KeyCiteError as e:
                _message(str(e), ERRORBOX)
                return
            for i, item in enumerate(found):
                results.addItem(item["label"], i)
            if found:
                results.selectItemPos(0, True)

        def disposing(self, _event):
            pass

    dialog.getControl("find").addActionListener(Find())
    dialog.createPeer(_create("com.sun.star.awt.Toolkit"), None)
    dialog.getControl("format").selectItemPos(core.FORMATS.index(fmt), True)
    chosen = None
    if dialog.execute() == 1:
        pos = dialog.getControl("results").getSelectedItemPos()
        at = dialog.getControl("format").getSelectedItemPos()
        if 0 <= pos < len(found):
            chosen = (found[pos], dialog.getControl("page").getText().strip(), core.FORMATS[at] if 0 <= at < len(core.FORMATS) else fmt)
    dialog.dispose()
    return chosen


def insert_citation(*_args):
    """Key › Insert Citation…: the picked work at the selection, in the document's format."""
    doc = _desktop().getCurrentComponent()
    if not doc or not doc.supportsService("com.sun.star.text.TextDocument"):
        _message("Open a Writer document to cite in it.", ERRORBOX)
        return
    try:
        key = _client()
        if key is None:
            _message("Connect Key Cite to Key first: Key › Connect to Key…", ERRORBOX)
            return
        chosen = _pick(key, _document_format(doc, key))
        if not chosen:
            return
        work, page, fmt = chosen
        if fmt != _stored_format(doc):
            _store_format(doc, fmt)
        cited = core.cite(key, [{"id": work["id"], "locator": page}], fmt=fmt)
    except core.KeyCiteError as e:
        if e.status == 401:
            core.forget_token(core.token_file())
            _message("Key no longer knows this add-in. Connect again: Key › Connect to Key…", ERRORBOX)
        else:
            _message(str(e), ERRORBOX)
        return
    _insert(doc, cited)


def _choose(items):
    """A list of what Key sent; answers the chosen item or None."""
    model = _create("com.sun.star.awt.UnoControlDialogModel")
    model.Title, model.Width, model.Height = "Insert from Key", 260, 150
    _add(model, "FixedText", "label", 8, 8, 244, 10, Label="Outputs Key sent to LibreOffice")
    _add(model, "ListBox", "items", 8, 20, 244, 104)
    _add(model, "Button", "insert", 146, 130, 60, 14, Label="Insert", PushButtonType=1, DefaultButton=True)
    _add(model, "Button", "cancel", 210, 130, 42, 14, Label="Cancel", PushButtonType=2)
    dialog = _create("com.sun.star.awt.UnoControlDialog")
    dialog.setModel(model)
    dialog.createPeer(_create("com.sun.star.awt.Toolkit"), None)
    listed = dialog.getControl("items")
    for i, item in enumerate(items):
        listed.addItem(item["label"], i)
    listed.selectItemPos(0, True)
    chosen = None
    if dialog.execute() == 1:
        pos = listed.getSelectedItemPos()
        if 0 <= pos < len(items):
            chosen = items[pos]
    dialog.dispose()
    return chosen


def _import_html(doc, cursor, item):
    """Writer's own HTML import at the cursor, from a temporary file."""
    import os
    import tempfile

    import unohelper
    from com.sun.star.beans import PropertyValue

    fd, path = tempfile.mkstemp(suffix=".html")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(core.html_document(item))
        prop = PropertyValue()
        prop.Name, prop.Value = "FilterName", "HTML (StarWriter)"
        cursor.insertDocumentFromURL(unohelper.systemPathToFileUrl(path), (prop,))
    finally:
        os.remove(path)


def insert_from_key(*_args):
    """Key › Insert from Key…: a review output Key sent here, in a section named for it."""
    doc = _desktop().getCurrentComponent()
    if not doc or not doc.supportsService("com.sun.star.text.TextDocument"):
        _message("Open a Writer document to insert into it.", ERRORBOX)
        return
    placed_path = core.placed_file()
    try:
        key = _client()
        if key is None:
            _message("Connect Key Cite to Key first: Key › Connect to Key…", ERRORBOX)
            return
        items = core.waiting(key, core.load_placed(placed_path))
    except core.KeyCiteError as e:
        if e.status == 401:
            core.forget_token(core.token_file())
            _message("Key no longer knows this add-in. Connect again: Key › Connect to Key…", ERRORBOX)
        else:
            _message(str(e), ERRORBOX)
        return
    if not items:
        _message("Nothing is waiting. In Key, insert a review output into LibreOffice first.")
        return
    item = items[0] if len(items) == 1 else _choose(items)
    if not item:
        return
    sections = doc.getTextSections()
    if sections.hasByName(item["section"]):
        # Sent again: the section's content is replaced where it is.
        anchor = sections.getByName(item["section"]).getAnchor()
        cursor = anchor.getText().createTextCursorByRange(anchor)
        cursor.setString("")
        _import_html(doc, cursor, item)
    else:
        view = doc.getCurrentController().getViewCursor()
        text = view.getText()
        cursor = text.createTextCursorByRange(view)
        text.insertControlCharacter(cursor, 0, False)  # PARAGRAPH_BREAK: the section gets its own paragraph
        section = doc.createInstance("com.sun.star.text.TextSection")
        section.setName(item["section"])
        text.insertTextContent(cursor, section, False)
        inner = text.createTextCursorByRange(section.getAnchor())
        _import_html(doc, inner, item)
    core.save_placed(placed_path, core.load_placed(placed_path) + [item["id"]])


g_exportedScripts = (insert_citation, insert_from_key, connect, disconnect)
