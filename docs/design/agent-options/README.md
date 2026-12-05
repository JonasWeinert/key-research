# Agent redesign: decisions

Status: **approved on 5 December 2026, not scheduled.** Implement only when asked. Each section
names the page that shows it, where each option has mocks in light and dark.

The problem: the agent (`plugins/org.key.agent`) looks and behaves like a coding tool attached to
a research app. It is an extra edge column beside the inspector, and it speaks in file paths,
diffs and tool calls instead of sources, notes and citations.

## What's inside, wherever it lives ([index.html](index.html), Today)

- Results use Key's own parts: sources as library rows with kind badges, citations as citation
  chips, and edits to notes as prose redlines in the reading face. No Markdown tables or line
  diffs for library work. Code and terminal output stay available, collapsed, for file work.
- One "worked for 12 s" summary line instead of a row per tool call.
- One proposal card, one primary button.
- The composer leads with context (removable chips). Agent, model and permissions go into one
  quiet menu.
- Shell grammar: a 40px header in line with the title band, `--kx-*` tokens only, and cards only
  where the layout already uses cards.
- One thread model everywhere, so a thread looks the same on every surface.

## Where it lives ([index.html](index.html))

- Every placement can be chosen: A inspector tab, B ask bar, C floating, D thread as a tab,
  E docked bottom panel.
- Default: **A** when the window is wide enough, **D** otherwise, **E** on a reader or editor.
- The extra `agentSidebar` edge column goes away. A is the inspector's **Info | Agent** tab.
- Status (working, needs you) shows in the status bar.

## Settings ([index.html](index.html), Settings)

One **AI & agents** page, with sections for the agent and for Key's own AI (it replaces today's
separate "Agent" and "AI assistant" pages):

- the default agent and model;
- the ACP command;
- where it opens, and its shortcut;
- what it sees, plus a "never share" list of tags and collections;
- a permissions table (Ask / Allow / Never per kind of action, with presets);
- standing instructions, per Key and per workspace;
- the working folder per workspace;
- threads: retention, steps expanded, notifications, Clear all.

## The agent window ([window.html](window.html))

- Kept as a separate window, redesigned as a **research desk**: a thread list sorted by state
  (Needs you, Running with progress, then by date), the conversation, and a **work pane**.
- The work pane follows what the thread is doing:
  - **Sources** (cited, read and set aside, searched) when answering;
  - **Draft** with tracked changes and Accept/Reject margin cards when writing a note or
    document (the thread list collapses to a rail);
  - **Evidence table** (cells linked to pages, rows to check, Save as database) when
    extracting or screening;
  - **Files / Terminal** only for threads that touched files.
- Hiding the pane (⌘\) gives the sidenote reading view: sources in the margin, steps as a
  timeline.

## Permissions and traces ([permissions.html](permissions.html))

1. **Asking.**
   - Requests name the effect in Key's terms and list the real items with checkboxes.
   - The primary button names the action ("Tag 3 sources").
   - Scope is a menu: Just this time, For this thread, or Always in the workspace (written to
     Settings).
   - Weight follows risk: reads never ask; reversible library changes get a quiet card;
     note and document edits arrive as tracked changes; commands get a plain-language line
     with the command underneath; permanent actions get a red card with no extended scope.
   - Queued requests stack, with Review all.
   - Variant: show the request in place, with pending tags on the library rows.
2. **Granted.**
   - Each thread's header gets an "N allowed" button. Its popover lists what's allowed (who
     allowed it and when) and what always asks, with Revoke on each.
   - Composer chips are only for context.
   - Settings gets a **Granted** list across threads and workspaces, plus recent decisions.
   - After a revoke, the next request asks again and says why.
3. **After the fact.**
   - A result card with Undo, and ⌘Z works too.
   - Provenance in the item's Info, with a leaf mark on agent-made tags and fields until the
     person touches them.
   - A **Changes** list in the work pane with Undo per change and Undo all.
   - Needs: library writes record their author (person or agent thread).
4. **Traces.**
   - One summary line, which expands into groups by purpose: Looked, Read, Changed, Couldn't.
   - Steps show queries with hit counts, sources with page ranges, and how each change was
     allowed. "Reasoning" shows a preview line.
   - Each step's Details shows the raw call and output.
   - A live strip while running: the current step, done and next, and Stop.
   - The window gets an **Activity** tab with filters, a **search log** and
     **Copy as methods**.

Suggested order: 1 and 4, then 3, then 2 and the search log.
