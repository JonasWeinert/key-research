// Font…, Paragraph…, Tabs… and Language run without their fields (the ribbon's launchers and menu
// rows, the status bar's language) open their dialogs, which then ask the engine for its seed.
import { registerInputDialog } from "../../state/controller";
import { textInputDialog } from "./text-params";

registerInputDialog(textInputDialog);
