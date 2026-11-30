export * from "../../shared/command-keys";
export const currentPlatform = (): "mac" | "windows" | "linux" =>
  typeof navigator === "undefined" ? "mac" : /Mac|iPhone|iPad/.test(navigator.platform) ? "mac" : /Win/.test(navigator.platform) ? "windows" : "linux";
