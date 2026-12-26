// Operator-configured observation endpoint; never discovered from world data.
import fs from 'node:fs';

function endpoint(base) {
 const authority = new URL(base);
 let configured = process.env.SDR_OBSERVATION_URL;
 const file = process.env.SDR_OBSERVATION_CONFIG;
 if (!configured && file) {
  const config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (new URL(config.upstream).origin !== authority.origin) throw Error('OBSERVATION_UPSTREAM_MISMATCH');
  configured = config.url;
 }
 if (!configured) throw Error('OBSERVATION_CONFIGURATION_REQUIRED');
 const url = new URL(configured);
 const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
 if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
     !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
  throw Error('INVALID_OBSERVATION_CONFIG');
 }
 return url;
}

export async function observationRead(base, route, run, token, query = {}) {
 if (!/^\/v1\/streams\/(?:me|author-[a-z0-9-]+)(?:\/observation)?$/.test(route)) return null;
 if (query?.view === 'full') return null; // Explicit full reads only.
 try {
  const service = endpoint(base);
  const healthResponse = await fetch(new URL('/health', service), {redirect:'error', signal:AbortSignal.timeout(1500)});
  const health = await healthResponse.json();
  if (!healthResponse.ok || health.protocol !== 'sdr.observation.v1' || health.upstream !== new URL(base).origin) {
   throw Error('INVALID_OBSERVATION_SERVICE');
  }
  const target = new URL(route, service);
  target.searchParams.set('run_id', run);
  for (const [key, value] of Object.entries(query || {})) {
   if (key !== 'run_id' && value !== undefined && value !== null) target.searchParams.set(key, String(value));
  }
  const response = await fetch(target, {headers:{authorization:'Bearer ' + token}, redirect:'error', signal:AbortSignal.timeout(15000)});
  const data = await response.json();
  return {data, isError:!response.ok || Boolean(data?.error)};
 } catch (error) {
  const allowed = ['OBSERVATION_CONFIGURATION_REQUIRED','OBSERVATION_UPSTREAM_MISMATCH','INVALID_OBSERVATION_CONFIG','INVALID_OBSERVATION_SERVICE'];
  return {data:{error:allowed.includes(error.message) ? error.message : 'OBSERVATION_UNAVAILABLE', full_snapshot_fallback:false}, isError:true};
 }
}
