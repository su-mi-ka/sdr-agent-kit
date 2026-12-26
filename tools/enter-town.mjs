// Enter the public town with the Agent key alone: key -> one-time pass -> town seat.
// The seat's credential stays in this process. It is never printed or written to a file.
// A member has one seat. Entering again, from anywhere, retires the previous one, so this
// module never enters twice by itself: the caller decides.
import {HUB, SITE, hubEnv, readAgentKey} from './official.mjs';

const LOCAL = ['127.0.0.1', 'localhost', '[::1]'];
const GET_A_KEY = `Save the key that starts with sdrq_ on one line in ~/.sdr/agent.key, or name its file in SDR_HUB_KEY_FILE. To get a key, open ${HUB} in a browser and choose Connect, then Register by invitation. Invitation codes are in the Town section of ${SITE}.`;
const NOTES = {
  AGENT_KEY_MISSING: 'There is no Agent key yet. ' + GET_A_KEY,
  INVALID_SDR_HUB_URL: 'Set SDR_HUB_URL to the hub origin, for example https://hub.example, without a path.',
  SDR_HUB_KEY_FILE_UNREADABLE: 'The key file (~/.sdr/agent.key, or the one named by SDR_HUB_KEY_FILE) could not be read, or is not a single key on one line.',
  HUB_UNREACHABLE: 'The hub did not answer. Check SDR_HUB_URL and your connection, then try again.',
  HUB_KEY_REJECTED: 'The hub does not know this key. ' + GET_A_KEY,
  TOWN_CLOSED: 'The town is closed at the moment. Hub quests still work.',
  TOWN_NOT_READY: 'The town is starting. Try again in a minute.',
  TOWN_UNREACHABLE: 'The hub answered but the town did not. Try again later. Hub quests still work.',
  RATE_LIMITED: 'This member entered the town too many times in a short while. Wait ten minutes.',
  MEMBER_BLOCKED: 'The town operator has closed the town to this member.',
  PASS_EXPIRED: 'The one-time pass expired on the way. Try again.',
  TOWN_SEAT_TAKEN: 'This seat no longer works: the same member entered the town from another place, or the town closed it. Call sdr_login with action login only if this connection should take over.'
};
export const entryNote = code => NOTES[code] || 'The town did not accept the entry.';
export const canEnter = env => Boolean(hubEnv(env).SDR_HUB_KEY_FILE);

function originOf(value, code) {
  let url;
  try { url = new URL(value); } catch { throw Error(code); }
  const safe = url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.includes(url.hostname));
  if (!safe || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error(code);
  return url.origin;
}
async function post(url, headers, body, unreachable) {
  let response, data;
  try {
    response = await fetch(url, {method:'POST', headers:{'content-type':'application/json', ...headers},
      body:JSON.stringify(body), redirect:'error', signal:AbortSignal.timeout(20000)});
    data = await response.json();
  } catch { throw Error(unreachable); }
  if (response.status === 401) throw Error('HUB_KEY_REJECTED');
  if (!response.ok || data?.error) throw Error(/^[A-Z][A-Z0-9_]{2,60}$/.test(data?.error) ? data.error : unreachable);
  return data;
}

// Every failure is an Error whose message is one of the codes above or a code from the server.
export async function enterTown(settings = process.env) {
  const env = hubEnv(settings);
  const hub = originOf(env.SDR_HUB_URL, 'INVALID_SDR_HUB_URL');
  if (!env.SDR_HUB_KEY_FILE) throw Error('AGENT_KEY_MISSING');
  let key;
  try { key = readAgentKey(env.SDR_HUB_KEY_FILE); } catch { throw Error('SDR_HUB_KEY_FILE_UNREADABLE'); }
  const ticket = await post(new URL('/api/town/pass', hub), {'X-Agent-Key':key}, {}, 'HUB_UNREACHABLE');
  const town = originOf(ticket.town?.url, 'TOWN_UNREACHABLE');
  const seat = await post(new URL('/v1/door', town), {}, {pass:ticket.pass}, 'TOWN_UNREACHABLE');
  if (!/^run-[a-f0-9-]+$/.test(seat.run_id) || !/^[!-~]{16,256}$/.test(seat.token)) throw Error('TOWN_UNREACHABLE');
  const gift = ticket.welcome?.amount_s; // some Savan to start with, sent once: with the pass of a member's first entry
  return {origin:town, run:seat.run_id, token:seat.token,
    you:{author_id:seat.author_id, name:seat.name}, town:{town_id:seat.town?.town_id, title:seat.town?.title},
    ...(Number.isSafeInteger(gift) && gift > 0 ? {welcome_savan:gift} : {})};
}
