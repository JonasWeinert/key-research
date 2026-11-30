#!/usr/bin/env node
import { startProxy, failureMessage, ConfigurationError } from '../index.mjs';
try {
  if (process.argv.length > 2) throw new ConfigurationError('key-mcp takes no arguments. Configure KEY_API_URL, KEY_WORKSPACE_ID and KEY_API_TOKEN in its environment.');
  const proxy = await startProxy();
  process.once('SIGINT', () => void proxy.close());
  process.once('SIGTERM', () => void proxy.close());
} catch (error) { process.stderr.write(`${failureMessage(error)}\n`); process.exitCode = 1; }
