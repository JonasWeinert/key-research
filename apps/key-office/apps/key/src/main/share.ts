// Share's main-process half is a presenter now (main/native-services.ts): the kernel decides
// os.share.show, writes and removes the copies made only to be shared, and picks what the
// sheet offers (crates/key-kernel/src/native.rs). What is left here names files main writes
// where the person chooses (an export's suggested name), the way the kernel names copies.

/** A file name that is safe on macOS and not empty. */
export function shareFileName(name: string, extension: string): string {
  const base = name.replace(/[\/:\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled";
  const ext = extension.replace(/^\.+/, "");
  return ext && !base.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? `${base}.${ext}` : base;
}
