// PowerPoint's own Format, Arrange, Review and slide-management dialogs, each registering itself on
// pptxRegistry. Engine-requested ones use the engine's ids (`sizePosition`, `columns`); commands run
// without their input open theirs through input-dialogs.ts.
import "./format.css";
import "./input-dialogs";
import "./size-position";
import "./alt-text";
import "./columns";
import "./bullets";
import "./replace-fonts";
import "./spelling";
import "./accessibility";
import "./rename";
import "./comment";
import "./action";
import "./placeholders";
import "./picture-compress";
import "./chart-elements";
import "./media-options";
import "./thesaurus";
import "./smart-art-text";
