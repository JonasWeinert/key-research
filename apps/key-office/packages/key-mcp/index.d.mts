import type { Readable, Writable } from "node:stream";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
export class ConfigurationError extends Error {}
export function configuration(environment: Record<string, string | undefined>): { url: URL; token: string };
export function failureMessage(error: unknown): string;
export function startProxy(options?: { environment?: Record<string, string | undefined>; input?: Readable; output?: Writable; fetch?: typeof fetch }): Promise<{ server: Server; remote: Client; close(): Promise<void> }>;
