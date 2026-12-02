// The shell's page (index.html). It only loads the shell's start-up (shell-start.tsx) as a chunk
// of its own. Pages that share the shell's modules (a PDF tab's page loads the plugins' renderer
// halves, and the note editor's chunk imports shell code) would otherwise import the chunk that
// mounts the shell, and draw a second shell in a PDF tab.
void import("./shell-start");
