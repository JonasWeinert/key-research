import type { ITheme } from "@xterm/xterm";
export function terminalTheme(element: HTMLElement): ITheme {
  const style = getComputedStyle(element), root = getComputedStyle(element.ownerDocument.documentElement), token = (name: string) => (style.getPropertyValue(`--kx-${name}`) || root.getPropertyValue(`--kx-${name}`)).trim();
  return { background: token("bg"), foreground: token("text"), cursor: token("accent"), cursorAccent: token("bg"), selectionBackground: token("accent-soft"),
    black: token("text"), brightBlack: token("text-2"), red: token("red"), brightRed: token("red"), green: token("green"), brightGreen: token("green"), yellow: token("amber"), brightYellow: token("amber"), blue: token("accent"), brightBlue: token("accent"), magenta: token("indigo"), brightMagenta: token("indigo"), cyan: token("accent"), brightCyan: token("accent"), white: token("text-2"), brightWhite: token("text") };
}
