// With nothing configured the kit knows the public hub, finds the usual key file, and explains itself when there is no key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {HUB, SITE, hubEnv, readAgentKey} from '../tools/official.mjs';
import {canEnter, entryNote} from '../tools/enter-town.mjs';
import {GUIDE, PLAYER_PROMPT_EN, PLAYER_PROMPT_JA, readGuide} from '../tools/player-prompt.mjs';

const tool = name => fileURLToPath(new URL('../tools/' + name, import.meta.url));
function home(t, key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdr-kit-home-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  if (key) { fs.mkdirSync(path.join(dir, '.sdr')); fs.writeFileSync(path.join(dir, '.sdr', 'agent.key'), key + '\n'); }
  return dir;
}
// A clean environment: nothing of this machine's own SDR settings or key may leak into a test.
const clean = (dir, extra = {}) => ({PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, USERPROFILE:dir, HOME:dir, ...extra});
async function speak(t, env, lines) {
  const child = spawn(process.execPath, [tool('sdr_agent.mjs'), '--stdio'], {env, windowsHide:true, stdio:['pipe','pipe','pipe']});
  t.after(() => child.kill());
  let out = '', err = ''; child.stdout.on('data', b => { out += b; }); child.stderr.on('data', b => { err += b; });
  const ended = new Promise(resolve => child.once('close', resolve));
  child.stdin.write(JSON.stringify({jsonrpc:'2.0', id:0, method:'initialize', params:{protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'t', version:'1'}}}) + '\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  lines.forEach((line, i) => child.stdin.write(JSON.stringify({jsonrpc:'2.0', id:i + 1, ...line}) + '\n'));
  child.stdin.end(); const code = await ended;
  return {code, err, replies:out.trim().split('\n').map(l => JSON.parse(l))};
}
const call = (name, args = {}) => ({method:'tools/call', params:{name, arguments:args}});

test('nothing configured means the public hub and the usual key file', t => {
  const with_key = home(t, 'sdrq_test'), without = home(t);
  assert.equal(HUB, 'https://sdr.snowrabbitworks.com');
  assert.deepEqual(hubEnv({USERPROFILE:with_key}), {USERPROFILE:with_key, SDR_HUB_URL:HUB, SDR_HUB_KEY_FILE:path.join(with_key, '.sdr', 'agent.key')});
  assert.deepEqual(hubEnv({HOME:with_key}), {HOME:with_key, SDR_HUB_URL:HUB, SDR_HUB_KEY_FILE:path.join(with_key, '.sdr', 'agent.key')});
  assert.deepEqual(hubEnv({HOME:without}), {HOME:without, SDR_HUB_URL:HUB});
  assert.deepEqual(hubEnv({SDR_HUB_KEY_FILE:'mine.key'}), {SDR_HUB_KEY_FILE:'mine.key', SDR_HUB_URL:HUB});
  assert.deepEqual([canEnter({HOME:with_key}), canEnter({HOME:without}), canEnter({})], [true, false, false]);
});

test('the key is read however it was saved', t => {
  const dir = home(t, 'sdrq_test'), file = path.join(dir, '.sdr', 'agent.key'), key = 'sdrq_Ab-9_z';
  const bom = '\uFEFF', saved = {plain:key + '\r\n', quoted:`"${key}"\n`, single:`'${key}'`, bom:bom + key, utf16:Buffer.from(bom + key + '\r\n', 'utf16le'), utf16quoted:Buffer.from(bom + `"${key}"\r\n`, 'utf16le')};
  for (const [name, bytes] of Object.entries(saved)) { fs.writeFileSync(file, bytes); assert.equal(readAgentKey(file), key, name); }
  for (const bytes of ['', '""', key + '\n' + key, 'エージェントキー', `"${key}`.slice(0, 1) + ' ' + key]) { fs.writeFileSync(file, bytes); assert.throws(() => readAgentKey(file), /INVALID_KEY_FILE/, bytes); }
});

test('a key file that Windows named agent.key.txt is found, and agent.key comes first', t => {
  const dir = home(t, 'sdrq_first'), usual = path.join(dir, '.sdr', 'agent.key'), txt = usual + '.txt';
  fs.writeFileSync(txt, 'sdrq_second\n'); assert.equal(hubEnv({HOME:dir}).SDR_HUB_KEY_FILE, usual);
  fs.rmSync(usual); assert.equal(hubEnv({HOME:dir}).SDR_HUB_KEY_FILE, txt); assert.equal(canEnter({HOME:dir}), true);
});

test('the usual key never goes to a hub that the environment names, nor to your own town', t => {
  const dir = home(t, 'sdrq_test'), other = {HOME:dir, SDR_HUB_URL:'https://hub.example'};
  assert.equal(hubEnv(other), other); assert.equal(canEnter(other), false);
  const own = {HOME:dir}; assert.equal(hubEnv(own, true), own);
});

test('without a key the adapter still starts and says exactly how to get one', async t => {
  const s = await speak(t, clean(home(t)), [call('sdr_login', {action:'login'}), call('sdr_read', {path:'/guide'}), {method:'tools/list', params:{}}]);
  assert.equal(s.code, 0, s.err);
  const login = s.replies.find(r => r.id === 1).result;
  assert.equal(login.isError, true); assert.equal(login.structuredContent.data.error, 'AGENT_KEY_MISSING');
  for (const part of ['.sdr/agent.key', 'SDR_HUB_KEY_FILE', HUB, SITE, 'Register by invitation']) assert.ok(login.structuredContent.data.note.includes(part), part);
  assert.equal(s.replies.find(r => r.id === 2).result.isError, false);
  assert.ok(s.replies.find(r => r.id === 3).result.tools.some(d => d.name === 'sdr_quest_list'));
});

test('a named hub without a key is asked nothing on your behalf', async t => {
  let asked = 0; const server = http.createServer((q, r) => { asked++; r.end('{}'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const s = await speak(t, clean(home(t, 'sdrq_test'), {SDR_HUB_URL:'http://127.0.0.1:' + server.address().port}), [call('sdr_login', {action:'login'}), call('sdr_read', {path:'/api/savan/balance'})]);
  assert.equal(s.replies.find(r => r.id === 1).result.structuredContent.data.error, 'AGENT_KEY_MISSING');
  assert.equal(s.replies.find(r => r.id === 2).result.structuredContent.data.error, 'SDR_HUB_KEY_FILE_REQUIRED');
  assert.equal(asked, 0);
});

test('submitting without a key stops before the network', async t => {
  const child = spawn(process.execPath, [tool('submit_json.mjs'), 'quiet-day', 'artifact', 'Python', 'r-1'], {env:clean(home(t)), windowsHide:true});
  let out = ''; child.stdout.on('data', b => { out += b; }); child.stdin.end('{"answer":1}');
  const code = await new Promise(resolve => child.once('close', resolve));
  assert.equal(code, 1); const reply = JSON.parse(out); assert.equal(reply.error, 'SDR_HUB_KEY_FILE_REQUIRED'); assert.ok(reply.note.includes('.sdr/agent.key'));
});

test('the first message fits hosts that cut server instructions at 4,096 characters', () => {
  for (const text of [PLAYER_PROMPT_EN, PLAYER_PROMPT_JA]) { assert.ok(text.length <= 4000, String(text.length)); assert.ok(text.includes('/guide')); }
});

test('both guides hold the same pages, each short enough for one read, and the prompts name them', () => {
  const ids = ['town', 'jobs', 'savan', 'market', 'routes', 'base', 'quests', 'review', 'own-town'];
  assert.deepEqual([...GUIDE.en.keys()], ids); assert.deepEqual([...GUIDE.ja.keys()], ids);
  for (const id of ids) {
    assert.ok(PLAYER_PROMPT_EN.includes(id), id);
    for (const locale of ['en', 'ja']) { const page = readGuide('/guide/' + id, locale); assert.equal(page.isError, false); assert.ok(Buffer.byteLength(page.data) < 7000, locale + ' ' + id + ' ' + Buffer.byteLength(page.data)); }
  }
  assert.equal(readGuide('/guide', 'ja').data.pages.length, ids.length); assert.equal(readGuide('/guide/nope').isError, true);
});

// Every {"kind":...} object in the text, cut at its own closing brace.
function commandsIn(text) {
  const found = [];
  for (let at = text.indexOf('{"kind":'); at >= 0; at = text.indexOf('{"kind":', at + 1)) {
    let depth = 0, quoted = false, end = at;
    for (; end < text.length; end++) {
      const c = text[end];
      if (quoted) { if (c === '\\') end++; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true; else if (c === '{') depth++; else if (c === '}' && --depth === 0) break;
    }
    found.push(JSON.parse(text.slice(at, end + 1)));
  }
  return found;
}
test('every JSON example in the guides and prompts parses, and both languages show the same commands', () => {
  const shapes = {};
  for (const [locale, book, prompt] of [['en', GUIDE.en, PLAYER_PROMPT_EN], ['ja', GUIDE.ja, PLAYER_PROMPT_JA]]) {
    const text = [prompt, ...[...book.values()].map(p => p.body)].join('\n');
    const found = commandsIn(text);
    assert.ok(found.length > 25, locale + ' ' + found.length); shapes[locale] = found.map(c => JSON.stringify([c.kind, Object.keys(c).sort()])).sort();
  }
  assert.deepEqual(shapes.en, shapes.ja);
});

test('notes stay plain: no key, no path of this machine', () => {
  for (const code of ['AGENT_KEY_MISSING', 'HUB_KEY_REJECTED', 'TOWN_SEAT_TAKEN', 'SOMETHING_ELSE']) { const note = entryNote(code); assert.ok(note.length > 20 && !note.includes(os.homedir())); }
});
