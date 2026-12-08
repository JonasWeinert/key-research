// The PDF tab's page (pdf.html) loads the PDF plugin's window through this module. A module
// import resolves on disk in both the dev server and the build; a <script src> that climbs
// above the renderer folder only works in the build (the dev server cuts it off at its root
// and the reader stays blank).
import "../../../../../../plugins/org.key.pdf/ui/window.tsx";
