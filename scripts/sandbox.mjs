// Runs the plugin in the installed Obsidian, with its own profile and vault under .sandbox/.
//   node scripts/sandbox.mjs          keeps the vault and leaves Obsidian open
//   node scripts/sandbox.mjs --test   starts from a clean vault, runs the checks, and quits
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TEST = process.argv.includes('--test');
const PORT = Number(process.env.SANDBOX_PORT ?? (TEST ? 9334 : 9333));
const APP = process.env.OBSIDIAN_PATH ?? '/Applications/Obsidian.app/Contents/MacOS/Obsidian';
const base = path.join(ROOT, '.sandbox', TEST ? 'test' : 'play');
const vault = path.join(base, 'vault');
const profile = path.join(base, 'profile');
const TIME_LIMIT = 120_000;
const ID = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).id;

const EXISTING = `# Existing

before

\`\`\`mermaid
venn-beta
  title Team
  set A["Frontend"]:20
    text t1["React"]
  set B["Backend"]:12
  union A,B["Shared"]:3
    text t2["OpenAPI"]
  style A,B fill:#ffd166
\`\`\`

after
`;

if (!fs.existsSync(APP)) throw new Error(`Obsidian is not at ${APP}. Set OBSIDIAN_PATH.`);
const running = await fetch(`http://127.0.0.1:${PORT}/json`).then(() => true, () => false);
if (running) throw new Error(`Port ${PORT} is in use. Quit the sandbox Obsidian from an earlier run first.`);
if (TEST) fs.rmSync(base, { recursive: true, force: true });
const pluginDir = path.join(vault, '.obsidian', 'plugins', ID);
fs.mkdirSync(pluginDir, { recursive: true });
fs.mkdirSync(profile, { recursive: true });
for (const file of ['main.js', 'manifest.json', 'styles.css']) {
  const link = path.join(pluginDir, file);
  fs.rmSync(link, { force: true });
  fs.symlinkSync(path.join(ROOT, file), link);
}
const seed = (file, text) => fs.existsSync(file) || fs.writeFileSync(file, text);
seed(path.join(vault, 'Existing.md'), EXISTING);
seed(path.join(vault, 'New.md'), 'hello\n');
seed(path.join(vault, '.obsidian', 'community-plugins.json'), JSON.stringify([ID]));
seed(path.join(profile, 'obsidian.json'), JSON.stringify({ vaults: { sandbox000000001: { path: vault, ts: 1, open: true } } }));

const child = spawn(APP, [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' });
const exited = new Promise((resolve) => child.once('exit', resolve));
const parent = process.ppid;
let stop;
const stopped = new Promise((resolve, reject) => {
  // Ctrl+C is the usual way to end a manual sandbox, so only a test run counts it as a failure.
  stop = (reason) => (TEST ? reject(new Error(reason)) : resolve(0));
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(`Stopped by ${signal}.`));
// npm does not pass SIGHUP on. It ends, and this script gets a new parent.
if (process.env.npm_lifecycle_event) setInterval(() => process.ppid === parent || stop('npm ended.'), 500);
if (TEST) setTimeout(stop, TIME_LIMIT, `The checks did not finish in ${TIME_LIMIT / 1000} seconds.`);
exited.then(() => stop('Obsidian quit.'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect() {
  for (let i = 0; i < 150; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = pages.find((p) => p.type === 'page' && p.url.includes('index.html'));
      if (page) {
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
        return socket;
      }
    } catch {}
    await sleep(200);
  }
  throw new Error('Obsidian did not start.');
}

async function main() {
  const socket = await connect();
  const pending = new Map();
  let next = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  socket.onclose = () => stop('The connection to Obsidian closed.');
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(++next, resolve);
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const run = async (body) => {
    const { result } = await send('Runtime.evaluate', { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  const until = async (expression, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) {
      try {
        if (await run(`return !!(${expression})`)) return true;
      } catch {}
    }
    return false;
  };

  await until('window.app?.workspace?.layoutReady');
  await run(`await app.plugins.setEnable(true); await app.plugins.enablePluginAndSave(${JSON.stringify(ID)})`);
  await until(`document.querySelector('.modal-container')`, 1500);
  await run(`app.setting.close(); document.querySelectorAll('.modal-close-button, .modal-header-button').forEach((b) => b.click())`);
  if (!(await until(`app.plugins.plugins[${JSON.stringify(ID)}] && !document.querySelector('.modal-container')`))) {
    throw new Error('The plugin did not load.');
  }

  if (TEST) {
    const { check } = await import('./e2e.mjs');
    return check({ send, run, until, EXISTING });
  }
  await run(`await app.workspace.openLinkText('Existing', '', false)`);
  console.log(`The sandbox vault is ${vault}\nRun "npm run dev" in another terminal, then press Cmd+R in the sandbox to load a new build.`);
  return stopped;
}

let failures = 1;
try {
  failures = await Promise.race([main(), stopped]);
} catch (error) {
  console.error(error);
} finally {
  child.kill();
  setTimeout(() => child.kill('SIGKILL'), 5000);
  await exited;
}
process.exit(failures ? 1 : 0);
