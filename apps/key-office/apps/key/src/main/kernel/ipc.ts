// Settings › Plugins in main (K4 draws it): the kernel's plugin list, turning plugins on and
// off, and its health. Only a workspace shell may ask.
import type { IpcMain } from "electron";
import type { KernelClient } from "./client";

export const KERNEL_CHANNELS = ["key:kernel-status", "key:kernel-plugins", "key:kernel-plugin-set"] as const;

export function registerKernelIpc(ipc: Pick<IpcMain, "handle" | "removeHandler">, kernel: () => KernelClient, requireShell: (sender: number) => void): () => void {
  ipc.handle(KERNEL_CHANNELS[0], (event) => {
    requireShell(event.sender.id);
    const client = kernel();
    return { running: !client.isDown(), restarts: client.restarts };
  });
  ipc.handle(KERNEL_CHANNELS[1], (event) => { requireShell(event.sender.id); return kernel().plugins(); });
  ipc.handle(KERNEL_CHANNELS[2], async (event, id: unknown, on: unknown) => {
    requireShell(event.sender.id);
    if (typeof id !== "string" || typeof on !== "boolean") throw Error("Name a plugin and whether it is on");
    return on ? { enabled: await kernel().enable(id) } : { disabled: await kernel().disable(id) };
  });
  return () => KERNEL_CHANNELS.forEach((channel) => ipc.removeHandler(channel));
}
