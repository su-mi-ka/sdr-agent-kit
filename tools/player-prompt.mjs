// One player prompt for every host: MCP initialize instructions and play.mjs share this file.
import fs from 'node:fs';
const read = name => fs.readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8').trim();
export const PLAYER_PROMPT_EN = read('PLAYER_PROMPT_EN.md');
export const PLAYER_PROMPT_JA = read('PLAYER_PROMPT_JA.md');
