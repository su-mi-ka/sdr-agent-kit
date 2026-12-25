// Regression cases observed on 2026-10-15. No real identities, servers or models.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Residence} from '../tools/residence.mjs';

test('lost logout reply retries the same committed operation', async () => {
  const receipts = new Map();
  let mutations = 0, attempts = 0;
  const resident = new Residence(async (method, path, body) => {
    if (body.action === 'login') return {data:{desired:'online',connected:true,session_id:'old',checkpoint:{}}};
    assert.equal(body.action, 'logout');
    assert.equal(body.session_id, 'old');
    attempts++;
    if (receipts.has(body.request_id)) return receipts.get(body.request_id);
    mutations++;
    const reply = {data:{desired:'offline'}};
    receipts.set(body.request_id, reply);
    throw Error('response lost after commit');
  });
  try {
    await resident.login();
    assert.equal(resident.fence({residence_session:'forged'}).residence_session, 'old');
    assert.equal((await resident.close()).confirmed, true);
    assert.equal(mutations, 1);
    assert.equal(attempts, 2);
    assert.throws(() => resident.fence({}), /RESIDENCE_NOT_CONNECTED/);
  } finally { await resident.close(); }
});

test('closing during login exits the acquired session without starting heartbeat', async () => {
  let release, logouts = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const resident = new Residence(async (method, path, body) => {
    if (body.action === 'login') {
      await gate;
      return {data:{desired:'online',connected:true,session_id:'race',checkpoint:{}}};
    }
    assert.equal(body.action, 'logout');
    assert.equal(body.session_id, 'race');
    logouts++;
    return {data:{desired:'offline'}};
  });
  const opening = resident.login();
  const closing = resident.close();
  release();
  await opening;
  assert.equal((await closing).confirmed, true);
  assert.equal(logouts, 1);
  assert.equal(resident.timer, null);
  assert.equal(resident.status().connected, false);
});

test('unavailable logout remains pending and blocks world writes', async () => {
  const ids = [];
  let reachable = false;
  const resident = new Residence(async (method, path, body) => {
    if (body.action === 'login') return {data:{desired:'online',connected:true,session_id:'pending',checkpoint:{}}};
    assert.equal(body.action, 'logout');
    assert.equal(body.session_id, 'pending');
    ids.push(body.request_id);
    if (!reachable) throw Error('offline');
    return {data:{desired:'offline'}};
  });
  await resident.login();
  assert.equal((await resident.close()).confirmed, false);
  assert.equal(resident.status().logout_pending, true);
  assert.throws(() => resident.fence({}), /RESIDENCE_NOT_CONNECTED/);
  await assert.rejects(resident.login(), /LOGOUT_PENDING/);
  reachable = true;
  assert.equal((await resident.close()).confirmed, true);
  assert.equal(new Set(ids).size, 1);
});

test('an old session cannot log out its replacement', async () => {
  let current = 'old';
  const resident = new Residence(async (method, path, body) => {
    if (body.action === 'login') return {data:{desired:'online',connected:true,session_id:current,checkpoint:{}}};
    assert.equal(body.action, 'logout');
    assert.equal(body.session_id, 'old');
    if (body.session_id !== current) return {data:{error:'RESIDENCE_EXPIRED'},isError:true};
    current = null;
    return {data:{desired:'offline'}};
  });
  await resident.login();
  current = 'new';
  assert.equal((await resident.close()).confirmed, false);
  assert.equal(current, 'new');
  assert.equal(resident.status().connected, false);
});
