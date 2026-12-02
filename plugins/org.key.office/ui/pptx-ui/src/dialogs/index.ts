// The presentation editor's dialogs: each module registers itself on `pptxRegistry`. `shared/`
// binds the office kit's shared dialog bodies (Font, Paragraph, Find…) to DeckCraft's commands;
// `design/` and `format/` are PowerPoint's own.
import "./zoom";
import "./shared";
import "./design";
import "./format";
