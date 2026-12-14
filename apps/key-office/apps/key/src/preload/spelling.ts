// Preload for SpellingService's hidden checker view (main/spelling.ts): keeps the view
// sandboxed and isolated while letting main ask Chromium's webFrame spellchecker over IPC.
import { ipcRenderer, webFrame } from "electron";

const MAX_SUGGESTIONS = 8;

ipcRenderer.on("spelling:probe", (_event, requestId: number) => {
  ipcRenderer.send("spelling:probe-result", requestId, webFrame.isWordMisspelled("qzxwvkjqzx"));
});

ipcRenderer.on("spelling:check", (_event, requestId: number, words: unknown) => {
  const list = Array.isArray(words) ? words.filter((w): w is string => typeof w === "string") : [];
  const results = list.map((word) => {
    const misspelled = webFrame.isWordMisspelled(word);
    return {
      word,
      misspelled,
      suggestions: misspelled ? webFrame.getWordSuggestions(word).slice(0, MAX_SUGGESTIONS) : [],
    };
  });
  ipcRenderer.send("spelling:result", requestId, results);
});
