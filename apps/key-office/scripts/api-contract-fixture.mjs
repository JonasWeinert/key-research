// Actual Rust preparation/Office validation on closed inputs; never invokes a host.
//   node scripts/api-contract-fixture.mjs < calls.json   errors by action, as JSON
//   node scripts/api-contract-fixture.mjs --build        builds it and prints the binary's path
// The project lives in the checkout's target folder (CARGO_TARGET_DIR when set) and is rewritten
// only when it changes, so a warm build takes a second. Vitest's global setup builds it once per
// run (apps/key/src/main/kernel/test-global.ts); the contract test runs the binary.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packages } from '../tools/plugin-packages.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const target = () => process.env.CARGO_TARGET_DIR || join(root, 'target');

function project() {
  // Plugin packages' actions are prepared from their manifests (key-plugin).
  const crates = packages(root).filter((p) => p.crate);
  const packageDeps = [`key-plugin={path=${JSON.stringify(join(root, 'crates/key-plugin'))}}`, ...crates.map((p) => `${p.crate}={path=${JSON.stringify(join(root, p.folder, 'crates', p.crate))}}`)].join('\n');
  const plugins = crates.map((p) => `${p.crate.replaceAll('-', '_')}::plugin()`).join(',');
  const cargo = `[package]\nname="key-b2-contract"\nversion="0.1.0"\nedition="2024"\nlicense="MIT"\n[[bin]]\nname="key-b2-contract"\npath="main.rs"\n[dependencies]\nkey-actions={path=${JSON.stringify(join(root, 'crates/key-actions'))}}\nkey-office-actions={path=${JSON.stringify(join(root, 'plugins/org.key.office/crates/key-office/actions'))}}\n${packageDeps}\nserde_json="1"\n[workspace]\n[patch.crates-io]\npdfium-render={path=${JSON.stringify(join(root, 'vendor/pdfium-render-tile'))}}\n`;
  const main = `use std::io::Read;
use serde_json::{Value,json};
struct NeverHost;
impl key_office_actions::Host for NeverHost {
 fn request(&self,_:&str,_:Value)->Result<(Value,Option<Vec<u8>>),String>{panic!("Closed input reached a host")}
 fn kind_of(&self,_:u64)->Option<String>{panic!("Closed input reached document ownership")}
 fn engines(&self)->Vec<(String,Vec<String>)>{panic!("Closed input reached engine discovery")}
}
fn main(){
 let mut input=String::new();std::io::stdin().read_to_string(&mut input).unwrap();
 let calls:Vec<Value>=serde_json::from_str(&input).unwrap();let mut errors=serde_json::Map::new();
 let packages=vec![${plugins}];
 for call in calls {let name=call["name"].as_str().unwrap();let params=call["params"].clone();
 let error=if call["target"]=="desktop"{match key_plugin::prepare(&packages,name,params.clone()){Some(Err(key_plugin::PrepareError::Invalid(m)))=>json!({"action":name,"code":"invalid_params","message":m}),Some(Ok(_))=>panic!("Closed desktop input accepted: {name}"),None=>match key_actions::prepare(name,params){Err(e)=>serde_json::to_value(e).unwrap(),Ok(_)=>panic!("Closed desktop input accepted: {name}")}}}
 else if call["target"]=="main"{match key_actions::prepare_main(name,params){Err(e)=>serde_json::to_value(e).unwrap(),Ok(_)=>panic!("Closed main input accepted: {name}")}}
 else {match key_office_actions::run(&NeverHost,name,params){Err(e)=>json!(e),Ok(_)=>panic!("Closed Office input accepted: {name}")}};
 errors.insert(name.to_string(),error);}
 println!("{}",Value::Object(errors));
}`;
  return { cargo, main };
}

const write = (file, text) => { if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text); };

/** Builds the fixture (warm: a second) and answers the binary's path. */
export function buildFixture({ quiet = true } = {}) {
  const dir = join(target(), 'key-b2-contract');
  mkdirSync(dir, { recursive: true });
  const { cargo, main } = project();
  write(join(dir, 'Cargo.toml'), cargo);
  write(join(dir, 'main.rs'), main);
  execFileSync('cargo', ['build', '--offline', ...(quiet ? ['--quiet'] : []), '--manifest-path', join(dir, 'Cargo.toml')], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CARGO_TARGET_DIR: target() } });
  return join(target(), 'debug', 'key-b2-contract');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const binary = buildFixture();
  if (process.argv.includes('--build')) console.log(binary);
  else {
    const result = spawnSync(binary, [], { input: readFileSync(0, 'utf8'), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) throw Error('Rust closed-input contract fixture failed');
    process.stdout.write(result.stdout);
  }
}
