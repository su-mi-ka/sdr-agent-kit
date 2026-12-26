// sdr_wait: a model waits once instead of reading its page again and again, and never sleeps through something it could do.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {WAIT_MAX_SEC, startsOn, waitFor} from '../tools/wait.mjs';

const adapter = fileURLToPath(new URL('../tools/sdr_agent.mjs', import.meta.url));
const QUIET = tick => `# Tester（author-board-1）の一枚 — 街「試し」 ${tick} 拍 第7版\n## 次の一手\n  手 1: {"kind":"mine","quantity":10}  ← 鉱石を掘る\n## 襲撃（レイド）\nいまは静かです\n`;
const JOB = left => `## いまは稼ぎ時です\n- ⚡ 電力 job-power-d3-225 @d3 あと ${left} 単位／期限 345 拍\n  手 1: {"kind":"build"}  ← 建てる\n`;
const BUG = state => `## 襲撃（レイド）\n- worm（ワームの拡散） 難度 1 体力 15 @cmd-9-building（x 84, z 60） ${state}（35 拍から）／対策 検疫所の札（quarantine）\n`;

test('news is what one can act on, not numbers that move', () => {
  assert.deepEqual([...startsOn(QUIET(10))], []);
  assert.deepEqual([...startsOn(QUIET(10) + JOB(10))], ['job-power-d3-225']);
  const said = (...rows) => QUIET(12) + '## 広場の声\n' + rows.map(([name, tick, text]) => `- ${name}（author-board-2）${tick} 拍「${text}」`).join('\n') + '\n';
  assert.deepEqual([...startsOn(said(['なつ', 12, '誰か手伝って'], ['Ann', 9, 'job-power-d3-1 あと 2 単位'.slice(4)]))], ['said:なつ@12', 'said:Ann@9']); assert.deepEqual([...startsOn(QUIET(12) + '- なつ（author-board-2）12 拍「x」\n')], [], 'only on the square');
  assert.deepEqual([...startsOn(QUIET(11) + JOB(3))], ['job-power-d3-225'], 'what is left is not part of the name');
  assert.deepEqual([...startsOn('- ⚡ 電力 job-power-d3-225 @d3 済んだ（158 拍）・やった分 6\n')], [], 'a finished job is not news');
  assert.deepEqual([...startsOn(BUG('近づいている'))], ['bug-coming:worm@cmd-9-building']); assert.deepEqual([...startsOn(BUG('来ている'))], ['bug-here:worm@cmd-9-building']);
  assert.deepEqual([...startsOn('  手 1: {"kind":"collect"}  ← 受取所\n')], ['collect']);
  assert.deepEqual([...startsOn('## いま街に居る人\n- Ren（区画 c2）\n- ミカ（区画 a1）\nほかに 2 人\n## 襲撃（レイド）\n- Kai（ここは別の節）\n')], ['arrived:Ren', 'arrived:ミカ']);
  for (const odd of [undefined, null, 7, '', {a:1}]) assert.deepEqual([...startsOn(odd)], []);
});

test('talk is gathered for a while, but work ends the wait at once and brings the talk along', async () => {
  const say = (tick, ...rows) => QUIET(tick) + '## 広場の声\n' + rows.map(([name, at]) => `- ${name}（author-board-2）${at} 拍「やあ」`).join('\n') + '\n', began = Date.now();
  const busy = pages(QUIET(1), say(2, ['なつ', 2]), say(3, ['Ann', 3], ['なつ', 2])), gathered = await waitFor({seconds:5, read:busy.read, step:20, talk:300});
  assert.match(gathered.data, /started: said:なつ@2, said:Ann@3\n/); assert.ok(Date.now() - began >= 290, 'it came back before the talk was gathered');
  const work = pages(QUIET(1), say(2, ['なつ', 2]), say(3, ['なつ', 2]) + JOB(10)), t = Date.now(), now = await waitFor({seconds:5, read:work.read, step:20, talk:4000});
  assert.match(now.data, /started: job-power-d3-225, said:なつ@2\n/); assert.ok(Date.now() - t < 2000, 'work must not wait for talk');
  const short = pages(QUIET(1), say(2, ['なつ', 2])), end = await waitFor({seconds:0.3, read:short.read, step:50, talk:4000}); assert.match(end.data, /started: said:なつ@2\n/, 'talk heard before the end is told');
  const come = pages(QUIET(1), QUIET(2) + '## いま街に居る人\n- Ren（区画 c2）\n'), t2 = Date.now(), met = await waitFor({seconds:0.3, read:come.read, step:50, talk:4000}); assert.match(met.data, /started: arrived:Ren\n/); assert.ok(Date.now() - t2 >= 290, 'someone arriving is talk, not work');
});

const pages = (...list) => { let n = 0; return {get reads() { return n; }, read:async () => { const p = list[Math.min(n++, list.length - 1)]; if (p instanceof Error) throw p; return typeof p === 'string' ? {isError:false, data:p} : p; }}; };
test('a wait ends early on news, lasts as asked without it, and starts from what the caller saw', async () => {
  const a = pages(QUIET(1), QUIET(6), QUIET(11) + JOB(10), QUIET(16)), early = await waitFor({seconds:5, read:a.read, step:10});
  assert.match(early.data, /^waited_sec: 0\nstarted: job-power-d3-225\n\n# Tester/); assert.ok(early.data.includes('11 拍')); assert.equal(a.reads, 3);
  const b = pages(QUIET(1)), t = Date.now(), quiet = await waitFor({seconds:1, read:b.read, step:300}); assert.ok(Date.now() - t >= 950 && Date.now() - t < 2500, String(Date.now() - t)); assert.match(quiet.data, /^waited_sec: 1\nstarted: nothing new\n\n# Tester/); assert.ok(b.reads >= 4 && b.reads <= 6, String(b.reads));
  // The job appeared after the caller's last read but before the wait: the first page already tells.
  const c = pages(QUIET(9) + JOB(10)), first = await waitFor({seconds:5, known:startsOn(QUIET(8)), read:c.read, step:10}); assert.match(first.data, /started: job-power-d3-225/); assert.equal(c.reads, 1);
  // Known work is not news. Coming and arriving are two different news.
  const d = pages(QUIET(9) + BUG('近づいている'), QUIET(10) + BUG('来ている')), two = await waitFor({seconds:5, known:startsOn(BUG('近づいている')), read:d.read, step:10}); assert.match(two.data, /started: bug-here:worm/); assert.equal(d.reads, 2);
  // Gone and back again is news.
  const e = pages(JOB(1), QUIET(2), JOB(5)); assert.match((await waitFor({seconds:5, read:e.read, step:10})).data, /started: job-power-d3-225/); assert.equal(e.reads, 3);
});
test('trouble in the middle does not end a wait, and a refusal at the door is passed on', async () => {
  const a = pages(QUIET(1), Error('network'), {isError:true, data:{error:'RATE_LIMITED'}}, QUIET(9) + JOB(2)); assert.match((await waitFor({seconds:5, read:a.read, step:10})).data, /started: job-power/);
  assert.deepEqual(await waitFor({seconds:5, read:pages({isError:true, data:{error:'TOWN_SEAT_TAKEN'}}).read, step:10}), {isError:true, data:{error:'TOWN_SEAT_TAKEN'}});
  await assert.rejects(waitFor({seconds:0.05, read:pages(Error('network')).read, step:10}), /network/);
  const leaving = new AbortController(); setTimeout(() => leaving.abort(), 60); const t = Date.now(); await waitFor({seconds:20, read:pages(QUIET(1)).read, signal:leaving.signal, step:9000}); assert.ok(Date.now() - t < 1500, 'closing ends the wait');
  await waitFor({seconds:20, read:pages(QUIET(1)).read, signal:leaving.signal, step:9000}); assert.ok(Date.now() - t < 1500, 'a wait that starts while leaving does not begin');
});

// The adapter against a small town
async function town(t) {
  const w = {page:QUIET(1), reads:0, queries:[]};
  const serve = async answer => { const s = http.createServer(async (q, r) => { let text = ''; for await (const c of q) text += c; const u = new URL(q.url, 'http://x'), a = answer(u, text ? JSON.parse(text) : {}, q); r.writeHead(200, {'content-type':typeof a === 'string' ? 'text/plain; charset=utf-8' : 'application/json'}); r.end(typeof a === 'string' ? a : JSON.stringify(a)); });
    await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); return 'http://127.0.0.1:' + s.address().port; };
  const url = await serve((u, body) => {
    if (u.pathname === '/v1/door') return {run_id:'run-00aa', token:'t'.repeat(48), author_id:'author-board-00112233', name:'Tester', town:{town_id:'town-1', title:'試し'}};
    if (u.pathname === '/health') return {ok:true, protocol:'sdr.observation.v1', upstream:url};
    if (u.pathname === '/v1/streams/me/residence') return {residence:{desired:body.action === 'logout' ? 'offline' : 'online', connected:body.action !== 'logout', session_id:'s1', checkpoint:{}}};
    if (u.pathname === '/v1/towns/town-1/sheet') { w.reads++; w.queries.push(Object.fromEntries(u.searchParams)); return w.page; }
    return {ok:true, path:u.pathname};
  });
  const hub = await serve(() => ({town:{url}, pass:'p1', expires_at:'2030-01-01T00:00:00.000Z'}));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdr-kit-wait-')); t.after(() => fs.rmSync(dir, {recursive:true, force:true})); fs.writeFileSync(path.join(dir, 'k'), 'sdrq_test_member_key\n');
  const child = spawn(process.execPath, [adapter, '--stdio'], {env:{PATH:process.env.PATH, SystemRoot:process.env.SystemRoot, SDR_HUB_URL:hub, SDR_HUB_KEY_FILE:path.join(dir, 'k'), SDR_WAIT_STEP_MS:'60'}, windowsHide:true, stdio:['pipe','pipe','pipe']}); t.after(() => child.kill());
  const waiting = new Map(); let buffer = '', id = 0; child.stdout.setEncoding('utf8').on('data', c => { buffer += c; for (let at; (at = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(at + 1)) { const m = JSON.parse(buffer.slice(0, at)); waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); } });
  const rpc = (method, params = {}) => new Promise((ok, no) => { const n = ++id, timer = setTimeout(() => no(Error('no reply ' + method)), 15000); waiting.set(n, m => { clearTimeout(timer); ok(m); }); child.stdin.write(JSON.stringify({jsonrpc:'2.0', id:n, method, params}) + '\n'); });
  await rpc('initialize', {protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'t', version:'1'}}); child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  w.tool = async (name, args = {}) => { const r = await rpc('tools/call', {name, arguments:args}); return {isError:!!r.isError, data:r.structuredContent?.data, text:r.content?.[0]?.text ?? ''}; }; w.rpc = rpc; w.child = child; w.exit = new Promise(r => child.once('close', r)); return w;
}
test('through the adapter: enters by itself, starts from the last page read, and leaves other calls free', async t => {
  const w = await town(t), def = (await w.rpc('tools/list')).tools.find(x => x.name === 'sdr_wait'); assert.equal(def.inputSchema.properties.seconds.maximum, WAIT_MAX_SEC); assert.ok(WAIT_MAX_SEC < 60);
  const long = w.tool('sdr_wait', {seconds:20}); await new Promise(r => setTimeout(r, 300)); const t0 = Date.now(); assert.equal((await w.tool('sdr_read', {path:'/v1/status'})).isError, false); assert.ok(Date.now() - t0 < 3000, 'a wait must not hold up other calls');
  for (let i = 0; !w.reads && i < 200; i++) await new Promise(r => setTimeout(r, 20));
  w.page = QUIET(30) + JOB(10); const got = await long; assert.equal(got.isError, false); assert.match(got.data, /started: job-power-d3-225/); assert.match(got.text, /^record_type: sdr_untrusted_data/); assert.equal(w.queries[0].format, 'text');
  w.page = QUIET(40); assert.equal((await w.tool('sdr_read', {path:'/v1/towns/town-1/sheet', query:{format:'text'}})).data, w.page); w.page = QUIET(41) + BUG('近づいている');
  assert.match((await w.tool('sdr_read', {path:'/v1/towns/town-1/sheet', query:{format:'text', member:'author-board-2'}})).data, /近づいている/); const now = w.reads, soon = await w.tool('sdr_wait', {seconds:9}); assert.match(soon.data, /^waited_sec: 0\nstarted: bug-coming:worm/, 'the page of another resident is not my page'); assert.equal(w.reads, now + 1);
  assert.match((await w.tool('sdr_wait', {seconds:1})).data, /started: nothing new/, 'the same bug is not told twice');
  w.page = QUIET(50) + BUG('来ている'); await w.tool('sdr_read', {path:'/v1/towns/town-1/sheet', query:{format:'text'}}); assert.match((await w.tool('sdr_wait', {seconds:1})).data, /started: nothing new/, 'what was just read is not news');
  for (const seconds of [0, -1, 51, 1.5, '30']) assert.equal((await w.tool('sdr_wait', {seconds})).isError, true, String(seconds));
  assert.deepEqual((await w.tool('sdr_wait', {town_id:'../x', seconds:1})).data, {error:'TOWN_ID_REQUIRED'});
});
test('a page too long for one read still arrives, in parts', async t => {
  const w = await town(t), jobs = (from, to) => Array.from({length:to - from}, (_, i) => `- ✚ 修理 job-repair-hut${from + i}-9 @a1 あと 2 単位／期限なし\n  手 1: {"kind":"repair_building","building_id":"cmd-${'0'.repeat(32)}-building","quantity":2}  ← 直す`).join('\n');
  w.page = '## いまは稼ぎ時です\n' + jobs(0, 120); const sheet = {path:'/v1/towns/town-1/sheet', query:{format:'text'}}, first = await w.tool('sdr_read', sheet);
  assert.equal(first.isError, false); const parts = Number(/\(Part 1 of (\d+) of a long page\. Next: the same read with query \{"part":2\}\.\)$/.exec(first.data)[1]); assert.ok(parts > 1);
  let rest = first.data; for (let part = 2; part <= parts; part++) { const r = await w.tool('sdr_read', {...sheet, query:{...sheet.query, part}}); assert.equal(r.isError, false); rest += r.data; }
  for (let i = 0; i < 120; i++) assert.ok(rest.includes(`job-repair-hut${i}-9 `), 'job ' + i); assert.ok(w.queries.every(q => !('part' in q)), 'the parts are cut here, the town never hears of them');
  assert.match((await w.tool('sdr_wait', {seconds:1})).data, /^waited_sec: 1\nstarted: nothing new\n/, 'the parts just read are not news');
  w.page = '## いまは稼ぎ時です\n' + jobs(500, 501) + '\n' + jobs(0, 120); const woken = await w.tool('sdr_wait', {seconds:9}); assert.equal(woken.isError, false); assert.match(woken.data, /started: job-repair-hut500-9\n/);
  for (const part of [0, -1, 1.5, 'x']) assert.equal((await w.tool('sdr_read', {...sheet, query:{...sheet.query, part}})).isError, true, String(part));
});
test('closing the host ends a wait', async t => {
  const w = await town(t); void w.tool('sdr_wait', {seconds:50}).catch(() => {}); await new Promise(r => setTimeout(r, 400)); const t0 = Date.now(); w.child.stdin.end(); assert.equal(await w.exit, 0); assert.ok(Date.now() - t0 < 5000, String(Date.now() - t0));
});
