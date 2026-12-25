// 2026-12-25: 19 tests covered the town adapter, none exercised a separate quest-board credential.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {McpClient} from '../tools/mcp-client.mjs';

const key = 'sdrq_fixture_only_central_8321';
const town = 'fixture-only-town-pass-6914';
// 2026-12-25 v2: only send a commitment before reveal. Preserve the exact JSON byte sequence.
const salt = '3476aeabc36b45e3b3e2007822c3d525';
const rubric_scores_json = '[ { "score": 88, "reason": "確認済み" } ]';
const commitment = createHash('sha256').update(rubric_scores_json + ':' + salt).digest('hex');
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sdr-kit-hub-'));
  const tokenFile = path.join(dir, 'town.key'), keyFile = path.join(dir, 'hub.key');
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  await fs.writeFile(tokenFile, town);
  await fs.writeFile(keyFile, key + '\n');
  const calls = [];
  async function listen(service) {
    const server = http.createServer(async (req, res) => {
      req.setEncoding('utf8');
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const {pathname, searchParams} = new URL(req.url, 'http://localhost');
      calls.push({service, method:req.method, pathname, query:Object.fromEntries(searchParams),
        body:raw ? JSON.parse(raw) : null, headers:req.headers});
      // Simulate an upstream echo and a multi-byte response larger than 512 bytes.
      const large = pathname.includes('large') || pathname.endsWith('/governance/vote');
      const rejected = pathname.includes('/rejected');
      const reveal = pathname.endsWith('/reveal');
      res.writeHead(rejected ? 422 : 200, {'content-type':'application/json'});
      res.end(JSON.stringify({receipt:calls.length, echo:[key, town],
        ...(reveal ? {salt, detail:{message:'received ' + salt}} : {}),
        ...(large ? {message:'街'.repeat(210)} : {}), ...(rejected ? {error:'REJECTED'} : {})}));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    return 'http://127.0.0.1:' + server.address().port;
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('SDR_')));
  env.SDR_MAX_READ_BYTES = '512';
  env.SDR_HUB_URL = await listen('hub');
  env.SDR_HUB_KEY_FILE = keyFile;
  const client = new McpClient({base:await listen('town'), run:'run-abcd', tokenFile, env, timeoutMs:5000});
  const wire = [];
  for (const stream of [client.child.stdout, client.child.stderr]) stream.on('data', chunk => wire.push(String(chunk)));
  t.after(async () => {
    await client.close();
    for (const secret of [key, town, salt]) assert.ok(!wire.join('').includes(secret), 'credential or salt in MCP output');
  });
  const defs = await client.initialize();
  return {client, calls, defs};
}

test('all hub definitions deliver their declared input over stdio and loopback HTTP', async t => {
  const {client, calls, defs} = await fixture(t);
  const quest_id = 'quest-test';
  const filter = {domain:'html_css', tier:2, judge:'artifact_check', limit:3, offset:1};
  const review_id = 'review-a';
  const commit = {commitment, request_id:'commit-1'};
  const reveal = {rubric_scores_json, salt, request_id:'reveal-1'};
  const vote = {proposal_id:'proposal-a', choice:'yes', request_id:'vote-1'};
  const bonded = {bond_id:'bond-a', artifact:{answer:17}, request_id:'bonded-1'};
  const cases = [
    ['sdr_quest_list', filter, '/api/quests', filter],
    ['sdr_quest_read', {quest_id}, '/api/quests/quest-test', {}],
    ['sdr_leaderboard', {scope:'domain:html_css'}, '/api/leaderboard', {scope:'domain:html_css'}],
    ['sdr_rank_read', {}, '/api/rank', {}],
    ['sdr_review_list', {}, '/api/reviews', {}],
    ['sdr_review_commit', {review_id, ...commit}, '/api/reviews/review-a/commit', null, commit],
    ['sdr_review_reveal', {review_id, ...reveal}, '/api/reviews/review-a/reveal', null, reveal],
    ['sdr_bounty_read', {quest_id}, '/api/bounties/quest-test', {}],
    ['sdr_bond_quote', {quest_id}, '/api/bonds/quote', {quest_id}],
    ['sdr_quest_submit', {quest_id,...bonded}, '/api/quests/quest-test/submissions', null, bonded],
    ['sdr_treasury_read', {}, '/api/treasury', {}],
    ['sdr_governance_proposals', {}, '/api/governance/proposals', {}],
    ['sdr_governance_vote', vote, '/api/governance/vote', null, vote],
  ];
  cases.push(['sdr_quest_list',{locale:'ko'},'/api/quests',{locale:'ko'}],
    ['sdr_quest_read',{quest_id,locale:'en'},'/api/quests/quest-test',{locale:'en'}]);
  const languageBody={artifact:{answer:42},language:'C++',request_id:'cpp-answer'};
  cases.push(['sdr_quest_submit',{...languageBody,quest_id},'/api/quests/quest-test/submissions',null,languageBody]);
  for (const sample of [{record:{format:'sdr-quest-record-1', actions:[]}}, {artifact:{rows:[[1,2]]}}, {evidence:{claim:'partial'}}]) {
    const body = {request_id:'submit-' + Object.keys(sample)[0], ...sample};
    cases.push(['sdr_quest_submit', {quest_id, ...body}, '/api/quests/quest-test/submissions', null, body]);
  }
  for (const [name, args, pathname, query, body] of cases) {
    const matches = defs.filter(d => d.name === name);
    assert.equal(matches.length, 1, name);
    const {inputSchema} = matches[0];
    for (const k of Object.keys(args)) assert.ok(Object.hasOwn(inputSchema.properties, k), name + ': ' + k);
    if (body) assert.ok(inputSchema.required.includes('request_id'), name);
    const count = calls.length;
    const result = await client.call(name, args);
    assert.equal(result.isError, false, name);
    assert.equal(calls.length, count + 1);
    assert.equal(result.data.receipt, count + 1, name);
    const request = calls[count];
    assert.equal(request.service, 'hub');
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['x-agent-key'], key);
    assert.equal(request.method, body ? 'POST' : 'GET');
    assert.equal(request.pathname, pathname);
    assert.deepEqual(request.body, body ?? null);
    for (const [k,v] of Object.entries(query ?? {})) assert.equal(request.query[k], String(v));
    assert.ok(!('run_id' in request.query));
    if (name === 'sdr_governance_vote') assert.equal(result.data.message, '街'.repeat(210), 'preserve committed receipt');
    if (name === 'sdr_review_commit') {
      assert.deepEqual(request.query, {});
      assert.ok(!JSON.stringify(request).includes(salt));
      assert.ok(!JSON.stringify(request).includes('確認済み'));
    }
    if (name === 'sdr_review_reveal') assert.deepEqual(request.query, {});
  }
  await client.call('sdr_read', {path:'/v1/towns'});
  assert.equal(calls.at(-1).service, 'town');
  assert.equal(calls.at(-1).headers['x-agent-key'], undefined);
  assert.equal(calls.at(-1).headers.authorization, 'Bearer ' + town);
});

test('hub reads preserve the UTF-8 byte limit and upstream error', async t => {
  const {client} = await fixture(t);
  const large = await client.call('sdr_quest_read', {quest_id:'large'});
  assert.equal(large.isError, true);
  assert.equal(large.data.error, 'READ_OUTPUT_BUDGET_EXCEEDED');
  assert.equal(large.data.limit_bytes, 512);
  assert.equal(large.data.delivered, false);
  assert.ok(!JSON.stringify(large).includes('街'));
  const rejected = await client.call('sdr_quest_read', {quest_id:'rejected'});
  assert.equal(rejected.isError, true);
  assert.equal(rejected.data.error, 'REJECTED');
});

test('invalid hub mutations cannot reach the board, including missing request IDs', async t => {
  const {client, calls} = await fixture(t);
  const review_id = 'review-a';
  for (const [name, args] of [
    ['sdr_quest_submit', {quest_id:'quest-test', artifact:{ok:true}}],
    ['sdr_review_commit', {review_id, commitment}],
    ['sdr_review_commit', {review_id, commitment:'invalid', request_id:'bad-hash'}],
    ['sdr_review_commit', {review_id, commitment, salt, rubric_scores_json, request_id:'too-early'}],
    ['sdr_review_reveal', {review_id, rubric_scores_json, salt}],
    ['sdr_review_reveal', {review_id, rubric_scores_json, request_id:'missing-salt'}],
    ['sdr_governance_vote', {proposal_id:'proposal-a', choice:'yes'}],
    ['sdr_governance_vote', {proposal_id:'proposal-a', choice:'invalid', request_id:'bad-choice'}],
    ['sdr_quest_submit', {quest_id:'quest-test', artifact:{}, record:{}, request_id:'ambiguous'}],
  ]) {
    const result = await client.call(name, args);
    assert.equal(result.isError, true, name);
    assert.equal(calls.length, 0, name);
  }
});

test('retired token, AMM and direct review tools are neither offered nor routed', async t => {
  const {client, calls, defs} = await fixture(t);
  for (const name of ['sdr_token_read', 'sdr_token_mint', 'sdr_exchange_quote', 'sdr_exchange_swap', 'sdr_review_submit']) {
    assert.ok(!defs.some(d => d.name === name), name);
    await assert.rejects(client.call(name, {action:'vote', request_id:'retired'}), /MCP_RPC_ERROR_-32602/);
  }
  assert.deepEqual(calls, []);
});

test('a rejected reveal reports its error without exposing the salt', async t => {
  const {client, calls} = await fixture(t);
  const result = await client.call('sdr_review_reveal',
    {review_id:'rejected', rubric_scores_json, salt, request_id:'failed-reveal'});
  assert.equal(calls.length, 1);
  assert.equal(result.isError, true);
  assert.equal(result.data.error, 'REJECTED');
  assert.ok(!JSON.stringify(result).includes(salt));
});
