import type { DatabaseClient, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";

/** Serializes body writes and survives the peek component being unmounted. */
export class DatabaseRowBodyWriter {
  private tail: Promise<void> = Promise.resolve();
  private latest: string;
  private saved: string;
  constructor(private commands: ReturnType<typeof databaseCommands>, private client: DatabaseClient, private rowId: string, initial: string) {
    this.latest = initial;
    this.saved = initial;
  }
  write(body: string): Promise<void> {
    this.latest = body;
    this.tail = this.tail.catch(() => {}).then(async () => {
      if (body === this.saved) return;
      await this.commands.apply(this.client.databaseId, this.client.revision ?? 0, [{ type: "setBody", rowId: this.rowId, body }]);
      this.saved = body;
    });
    return this.tail;
  }
  async flush(): Promise<void> {
    await this.tail.catch(() => {});
    if (this.latest !== this.saved) await this.write(this.latest);
  }
}
