// Capture provenance only. This never changes browser flags, DOM, pixels or baselines.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');

function recordEnvironment(browser, executablePath, args, directory = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens') {
  const executable = executablePath ? fs.realpathSync(executablePath) : null;
  const record = {
    capturedAt: new Date().toISOString(), browser: browser.version(), executable,
    executableSha256: executable ? createHash('sha256').update(fs.readFileSync(executable)).digest('hex') : null,
    args, platform: process.platform, arch: process.arch, release: os.release(),
    node: process.version, playwright: require('playwright-core/package.json').version,
    locale: { LANG: process.env.LANG ?? null, LC_ALL: process.env.LC_ALL ?? null },
  };
  fs.mkdirSync(directory, { recursive: true });
  fs.appendFileSync(path.join(directory, 'capture-environment.jsonl'), JSON.stringify(record) + '\n');
  return record;
}
module.exports = { recordEnvironment };
