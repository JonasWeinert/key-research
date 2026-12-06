"""Key Cite in LibreOffice Writer: Key › Insert Citation… searches the Key library and inserts the
picked work as a Zotero reference mark (name and text from Key), so Zotero's LibreOffice plugin and
Key both read it; Key › Connect to Key… pairs the add-in, Key › Disconnect forgets the token.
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


def _pick(key):
    """The citation dialog: a search field, the results, a page. Answers (work, page) or None."""
    model = _create("com.sun.star.awt.UnoControlDialogModel")
    model.Title, model.Width, model.Height = "Insert Citation", 260, 190
    _add(model, "FixedText", "searchLabel", 8, 8, 244, 10, Label="Search your library")
    _add(model, "Edit", "search", 8, 20, 190, 14)
    _add(model, "Button", "find", 202, 20, 50, 14, Label="Search", DefaultButton=True)
    _add(model, "ListBox", "results", 8, 40, 244, 100)
    _add(model, "FixedText", "pageLabel", 8, 148, 40, 10, Label="Page")
    _add(model, "Edit", "page", 44, 146, 60, 14)
    _add(model, "Button", "insert", 146, 168, 60, 14, Label="Insert", PushButtonType=1)
    _add(model, "Button", "cancel", 210, 168, 42, 14, Label="Cancel", PushButtonType=2)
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
    chosen = None
    if dialog.execute() == 1:
        pos = dialog.getControl("results").getSelectedItemPos()
        if 0 <= pos < len(found):
            chosen = (found[pos], dialog.getControl("page").getText().strip())
    dialog.dispose()
    return chosen


def insert_citation(*_args):
    """Key › Insert Citation…: the picked work as a Zotero reference mark at the selection."""
    doc = _desktop().getCurrentComponent()
    if not doc or not doc.supportsService("com.sun.star.text.TextDocument"):
        _message("Open a Writer document to cite in it.", ERRORBOX)
        return
    try:
        key = _client()
        if key is None:
            _message("Connect Key Cite to Key first: Key › Connect to Key…", ERRORBOX)
            return
        chosen = _pick(key)
        if not chosen:
            return
        work, page = chosen
        cited = core.cite(key, [{"id": work["id"], "locator": page}])
    except core.KeyCiteError as e:
        if e.status == 401:
            core.forget_token(core.token_file())
            _message("Key no longer knows this add-in. Connect again: Key › Connect to Key…", ERRORBOX)
        else:
            _message(str(e), ERRORBOX)
        return
    view = doc.getCurrentController().getViewCursor()
    text = view.getText()
    cursor = text.createTextCursorByRange(view)
    cursor.setString(cited["text"])
    mark = doc.createInstance("com.sun.star.text.ReferenceMark")
    mark.setName(cited["mark"])
    text.insertTextContent(cursor, mark, True)
    view.gotoRange(cursor.getEnd(), False)


g_exportedScripts = (insert_citation, connect, disconnect)
