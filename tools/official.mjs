// The public hub, and where this kit looks for your Agent key.
// SDR_HUB_URL points the kit at another hub. The usual key file belongs to the public hub alone:
// it is never sent to an address that came from SDR_HUB_URL.
import fs from 'node:fs';
import path from 'node:path';

export const SITE = 'https://snowrabbitworks.com';
export const HUB = 'https://sdr.snowrabbitworks.com';

export function hubEnv(env = process.env, ownTown = false) {
  if (env.SDR_HUB_URL || ownTown) return env;
  const home = env.USERPROFILE || env.HOME;
  // Windows editors add .txt without showing it, so that name counts too.
  const usual = home && ['agent.key', 'agent.key.txt'].map(name => path.join(home, '.sdr', name)).find(file => fs.existsSync(file));
  const file = env.SDR_HUB_KEY_FILE || usual;
  return {...env, SDR_HUB_URL:HUB, ...(file ? {SDR_HUB_KEY_FILE:file} : {})};
}

// The key as people really save it: alone on a line, inside quotes, or in the UTF-16 that older Windows shells write.
export function readAgentKey(file) {
  const raw = fs.readFileSync(file), utf16 = raw[0] === 0xff && raw[1] === 0xfe;
  const key = raw.toString(utf16 ? 'utf16le' : 'utf8').trim().replace(/^(["'`])(.*)\1$/s, '$2').trim();
  if (!/^[!-~]+$/.test(key)) throw Error('INVALID_KEY_FILE');
  return key;
}
