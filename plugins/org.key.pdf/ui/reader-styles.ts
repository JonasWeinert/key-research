// The reader's stylesheets, in one module: a PDF tab's reader imports it, and other views that
// show the reader (a review's full text) load it through `org.key.pdf.reading`
// (`loadReaderStyles`), never by path. What sizes and paints a root is scoped to the reader's
// own (`main.key-ui-root.key-pdf-reader`), so loading them in the main window leaves its sheets
// (every one a `.key-ui-root`) at their content's height.
import "@key-reader/styles.css";
import "./pdf-reader.css";
import "./pdf-ui-adapter.css";
