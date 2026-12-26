// The public town: one hub key opens it, one member has one seat, and no credential is ever printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {canEnter, enterTown, entryNote} from '../tools/enter-town.mjs';
import {McpClient} from '../tools/mcp-client.mjs';

const KEY = 'sdrq_test_member_key', AUTHOR = 'author-board-00112233';
const adapter = fileURLToPath(new URL('../tools/sdr_agent.mjs', import.meta.url));

async function serve(t, answer) {
  const server = http.createServer(async (request, response) => {
    let text = ''; for await (const chunk of request) text += chunk;
    const url = new URL(request.url, 'http://local'), body = text ? JSON.parse(text) : undefined;
    const reply = await answer({method:request.method, path:url.pathname, query:url.searchParams, headers:request.headers, body});
    response.writeHead(reply.status || 200, {'content-type':'application/json'}); response.end(JSON.stringify(reply.body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return 'http://127.0.0.1:' + server.address().port;
}
function keyFile(t, value = KEY + '\n') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdr-kit-enter-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'member.key'); fs.writeFileSync(file, value); return file;
}

// A hub and a town that keep the real rules: a pass works once, and a new entry retires the old seat.
async function world(t, over = {}) {
  const w = {entries:0, passes:0, hub:[], town:[], seat:null, forbid:new Set(), session:null};
  w.townUrl = await serve(t, request => {
    w.town.push(request);
    if (over.town) { const reply = over.town(request, w); if (reply) return reply; }
    if (request.path === '/v1/door') {
      if (request.body.pass !== 'pass-' + w.passes) return {body:{error:'PASS_USED'}};
      w.seat = ('seat' + ++w.entries).padEnd(48, 'x');
      return {body:{run_id:'run-00aa', token:w.seat, author_id:AUTHOR, name:'Tester', town:{town_id:'town-1', title:'Test town'}}};
    }
    if (request.path === '/health') return {body:{ok:true, protocol:'sdr.observation.v1', upstream:w.townUrl}};
    if (request.headers.authorization !== 'Bearer ' + w.seat || w.forbid.has(request.path)) return {body:{error:'FORBIDDEN'}};
    if (request.path === '/v1/streams/me/residence') {
      if (request.body.action === 'login') w.session = 'session-' + w.entries;
      return {body:{residence:{desired:request.body.action === 'logout' ? 'offline' : 'online', connected:request.body.action !== 'logout', session_id:w.session, checkpoint:{}}}};
    }
    return {body:{path:request.path, ok:true}};
  });
  w.hubUrl = await serve(t, request => {
    w.hub.push(request);
    if (over.hub) { const reply = over.hub(request, w); if (reply) return reply; }
    if (request.headers['x-agent-key'] !== KEY) return {status:401, body:{error:'UNAUTHORIZED'}};
    return {body:{town:{url:over.townUrl || w.townUrl}, pass:'pass-' + ++w.passes, expires_at:'2030-01-01T00:00:00.000Z'}};
  });
  return w;
}
function start(t, env) {
  const child = spawn(process.execPath, [adapter, '--stdio'], {env:{PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, ...env}, windowsHide:true, stdio:['pipe','pipe','pipe']});
  t.after(() => { child.stdin.end(); child.kill(); });
  const seen = {out:'', err:''}, waiting = new Map(); let buffer = '', id = 0;
  child.stderr.on('data', chunk => { seen.err += chunk; });
  child.stdout.setEncoding('utf8').on('data', chunk => {
    seen.out += chunk; buffer += chunk;
    for (let at; (at = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(at + 1)) { const m = JSON.parse(buffer.slice(0, at)); waiting.get(m.id)?.(m); waiting.delete(m.id); }
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id, timer = setTimeout(() => reject(Error('no reply: ' + method + ' ' + seen.err)), 15000);
    waiting.set(n, m => { clearTimeout(timer); resolve(m.result ?? m); });
    child.stdin.write(JSON.stringify({jsonrpc:'2.0', id:n, method, params}) + '\n');
  });
  const exit = new Promise(resolve => child.once('close', resolve));
  return {seen, rpc, exit, end:() => child.stdin.end(),
    async ready() { await rpc('initialize', {protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'t', version:'1'}}); child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); return this; },
    tool:async (name, args = {}) => { const r = await rpc('tools/call', {name, arguments:args}); return {isError:r.isError, data:r.structuredContent?.data, text:r.content?.[0]?.text}; }};
}
const settle = async (probe, label) => { for (let i = 0; i < 100; i++) { if (await probe()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail(label); };

test('one hub key becomes one town seat, and the hub key never reaches the town', async t => {
  const w = await world(t), env = {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)};
  assert.equal(canEnter(env), true); assert.equal(canEnter({SDR_HUB_URL:w.hubUrl}), false);
  const seat = await enterTown(env);
  assert.deepEqual(seat, {origin:w.townUrl, run:'run-00aa', token:w.seat, you:{author_id:AUTHOR, name:'Tester'}, town:{town_id:'town-1', title:'Test town'}});
  assert.equal(w.hub[0].path, '/api/town/pass'); assert.equal(w.hub[0].headers['x-agent-key'], KEY);
  assert.ok(!JSON.stringify(w.town).includes(KEY));
});

test('the Savan a member receives on the first entry is named in the login reply, and never invented', async t => {
  const gift = welcome => (request, w) => ({body:{town:{url:w.townUrl}, pass:'pass-' + ++w.passes, expires_at:'2030-01-01T00:00:00.000Z', ...(w.passes === 1 ? {welcome} : {})}});
  const first = await world(t, {hub:gift({amount_s:150})}), env = {SDR_HUB_URL:first.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}, a = await start(t, env).ready();
  assert.equal((await a.tool('sdr_read', {path:'/v1/towns'})).isError, false); // entering with a read must not lose the news
  assert.equal((await a.tool('sdr_login', {action:'login'})).data.welcome_savan, 150);
  assert.ok(!('welcome_savan' in (await a.tool('sdr_login', {action:'login'})).data), 'told once');
  assert.ok(!('welcome_savan' in await enterTown(env)), 'a later entry brings none');
  for (const odd of [undefined, null, {}, {amount_s:0}, {amount_s:'150'}, {amount_s:1.5}, 150]) { const w = await world(t, {hub:gift(odd)}); assert.ok(!('welcome_savan' in await enterTown({SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)})), JSON.stringify(odd)); }
});

test('refusals keep their reason and never leave a half-open seat', async t => {
  const file = keyFile(t), code = async (over, env = {}) => { const w = await world(t, over); return enterTown({SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:file, ...env}).then(() => 'ENTERED', e => e.message); };
  assert.equal(await code({}, {SDR_HUB_KEY_FILE:keyFile(t, 'another-key')}), 'HUB_KEY_REJECTED');
  assert.equal(await code({}, {SDR_HUB_KEY_FILE:file + '.missing'}), 'SDR_HUB_KEY_FILE_UNREADABLE');
  assert.equal(await code({}, {SDR_HUB_KEY_FILE:keyFile(t, 'two\nlines')}), 'SDR_HUB_KEY_FILE_UNREADABLE');
  assert.equal(await code({}, {SDR_HUB_URL:'http://hub.example'}), 'INVALID_SDR_HUB_URL');
  assert.equal(await code({}, {SDR_HUB_URL:'https://hub.example/api'}), 'INVALID_SDR_HUB_URL');
  assert.equal(await code({}, {SDR_HUB_URL:'http://127.0.0.1:1'}), 'HUB_UNREACHABLE');
  assert.equal(await code({hub:() => ({status:503, body:{error:'TOWN_CLOSED'}})}), 'TOWN_CLOSED');
  for (const townUrl of ['http://town.example', 'https://user:pw@town.example', 'https://town.example/x', 'file:///etc/passwd', 'x']) assert.equal(await code({townUrl}), 'TOWN_UNREACHABLE', townUrl);
  for (const error of ['PASS_EXPIRED', 'MEMBER_BLOCKED', 'RATE_LIMITED', 'TOWN_NOT_READY']) assert.equal(await code({town:r => r.path === '/v1/door' && {body:{error}}}), error);
  assert.equal(await code({town:r => r.path === '/v1/door' && {body:{error:'<b>not a code</b>'}}}), 'TOWN_UNREACHABLE');
  assert.equal(await code({town:r => r.path === '/v1/door' && {body:{run_id:'run-1', token:'short'}}}), 'TOWN_UNREACHABLE');
  for (const c of ['TOWN_CLOSED', 'RATE_LIMITED', 'TOWN_SEAT_TAKEN', 'SOMETHING_NEW']) assert.match(entryNote(c), /\.$/);
});

test('the adapter enters on the first town request, once, and prints no credential', async t => {
  const w = await world(t), a = await start(t, {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}).ready();
  await new Promise(resolve => setTimeout(resolve, 400)); assert.equal(w.passes, 0, 'starting the adapter must not enter');
  assert.equal((await a.tool('sdr_read', {path:'/admin/door'})).isError, true); assert.equal(w.passes, 0, 'a refused route must not enter');
  const reads = await Promise.all([a.tool('sdr_read', {path:'/v1/towns'}), a.tool('sdr_read', {path:'/v1/status'})]);
  assert.deepEqual(reads.map(r => r.isError), [false, false]); assert.equal(w.entries, 1);
  const login = await a.tool('sdr_login', {action:'login'});
  assert.equal(login.data.connected, true); assert.deepEqual(login.data.you, {author_id:AUTHOR, name:'Tester'}); assert.equal(login.data.town.town_id, 'town-1');
  assert.equal((await a.tool('sdr_write', {path:'/v1/towns/town-1/command', body:{request_id:'a', command:{kind:'join'}}})).isError, false);
  assert.equal((await a.tool('sdr_stream_read', {view:'compact'})).isError, false); assert.equal(w.entries, 1);
  assert.equal(w.town.at(-1).path, '/v1/streams/me', 'the town answers its own observation');
  a.end(); assert.equal(await a.exit, 0, a.seen.err);
  for (const secret of [KEY, w.seat, 'pass-1']) assert.ok(!(a.seen.out + a.seen.err).includes(secret), secret);
});

test('a town that was closed can be entered later without restarting', async t => {
  let closed = true;
  const w = await world(t, {hub:() => closed && {status:503, body:{error:'TOWN_CLOSED'}}}), a = await start(t, {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}).ready();
  const first = await a.tool('sdr_login', {action:'login'}); assert.equal(first.isError, true); assert.equal(first.data.error, 'TOWN_CLOSED'); assert.match(first.data.note, /closed/);
  assert.equal(w.hub.length, 1, 'one login, one attempt');
  closed = false; assert.equal((await a.tool('sdr_read', {path:'/v1/towns'})).isError, false); assert.equal((await a.tool('sdr_login', {action:'login'})).data.connected, true); assert.equal(w.entries, 1);
});

test('a seat taken elsewhere is named, is not fought over, and comes back only on an explicit login', async t => {
  const w = await world(t), a = await start(t, {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}).ready();
  await a.tool('sdr_login', {action:'login'});
  w.seat = 'another-adapter'.padEnd(48, 'y'); // the same member entered from another place
  const lost = await a.tool('sdr_read', {path:'/v1/towns'});
  assert.equal(lost.isError, true); assert.equal(lost.data.error, 'TOWN_SEAT_TAKEN'); assert.match(lost.data.note, /another place/);
  for (const [name, args] of [['sdr_write', {path:'/v1/towns/town-1/command', body:{request_id:'b', command:{kind:'join'}}}], ['sdr_stream_read', {}], ['sdr_narrate', {text:'hi'}]])
    assert.equal((await a.tool(name, args)).data.error, 'TOWN_SEAT_TAKEN', name);
  assert.equal(w.entries, 1, 'it must not re-enter by itself');
  const back = await a.tool('sdr_login', {action:'login'}); assert.equal(back.data.connected, true); assert.equal(w.entries, 2);
  assert.equal((await a.tool('sdr_read', {path:'/v1/towns'})).isError, false);
  w.seat = 'gone-again'.padEnd(48, 'z'); await a.tool('sdr_read', {path:'/v1/towns'});
  a.end(); assert.equal(await a.exit, 0, 'a retired seat has nothing to log out of: ' + a.seen.err);
});

test('the heartbeat notices a taken seat without a tool call', async t => {
  const w = await world(t), a = await start(t, {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}).ready();
  await a.tool('sdr_login', {action:'login'}); w.seat = 'elsewhere'.padEnd(48, 'q');
  await settle(async () => (await a.tool('sdr_login', {action:'status'})).data.connected === false, 'still connected after a heartbeat');
  assert.equal((await a.tool('sdr_narrate', {text:'hi'})).data.error, 'TOWN_SEAT_TAKEN');
});

test('an ordinary FORBIDDEN is passed on unchanged', async t => {
  const w = await world(t), a = await start(t, {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}).ready();
  w.forbid.add('/v1/towns/town-9');
  assert.equal((await a.tool('sdr_read', {path:'/v1/towns/town-9'})).data.error, 'FORBIDDEN');
  assert.equal((await a.tool('sdr_read', {path:'/v1/towns'})).isError, false);
});

test('the player accepts a fully named town or the hub key, and nothing in between', async t => {
  const w = await world(t), hub = {SDR_HUB_URL:w.hubUrl, SDR_HUB_KEY_FILE:keyFile(t)}, plain = {PATH:process.env.PATH, SystemRoot:process.env.SystemRoot};
  const refused = input => { let started; try { started = new McpClient(input); } catch (e) { return e.message; } started.child.kill(); return 'STARTED'; };
  assert.equal(refused({env:plain}), 'SDR_CONNECTION_CONFIGURATION_REQUIRED');
  assert.equal(refused({base:'https://town.example', env:{...plain, ...hub}}), 'SDR_CONNECTION_CONFIGURATION_REQUIRED');
  const client = new McpClient({env:{...plain, ...hub}});
  assert.ok((await client.initialize()).some(tool => tool.name === 'sdr_login'));
  assert.equal((await client.call('sdr_login', {action:'login'})).data.connected, true);
  await client.close(); assert.equal(w.entries, 1);
});
