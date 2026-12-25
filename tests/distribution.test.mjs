// 2026-12-25: The old image copied tools/ alone although player-prompt.mjs reads two files in docs/.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('player image contains every runtime prompt and no backup files',()=>{
 const ignore=read('.dockerignore').split(/\r?\n/);
 const build=read('Dockerfile');
 assert.ok(ignore.includes('**')&&ignore.includes('!docs/'));
 const docs=[...read('tools/player-prompt.mjs').matchAll(/read\('([^']+\.md)'\)/g)].map(m=>m[1]);
 assert.ok(docs.length>0);
 for(const filename of docs){
  assert.ok(ignore.includes('!docs/'+filename),filename);
  assert.ok(build.split(/\r?\n/).some(l=>l.startsWith('COPY ')&&l.includes('docs/'+filename)&&l.endsWith('./docs/')));
  assert.ok(read('docs/'+filename).includes('sdr_review_reveal'));
 }
 assert.ok(!ignore.some(l=>l.startsWith('!')&&l.includes('bak')));
 const overlay=read('compose.hub.yaml');
 assert.match(overlay,/SDR_HUB_URL/);
 assert.ok(overlay.includes('SDR_HUB_KEY_FILE: /run/secrets/hub_key'));
});
