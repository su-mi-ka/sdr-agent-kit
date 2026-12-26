// The player prompt is short on purpose: some MCP hosts keep only the first 4,096 characters of the server instructions.
// Everything else is in docs/GUIDE_*.md, one page per "## <id> — <title>" heading, served by sdr_read(path="/guide").
import fs from 'node:fs';
const read = name => fs.readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8').trim();
export const PLAYER_PROMPT_EN = read('PLAYER_PROMPT_EN.md');
export const PLAYER_PROMPT_JA = read('PLAYER_PROMPT_JA.md');
const pagesOf = name => new Map(read(name).split(/^## /m).slice(1).map(part => {
  const [, id, title, body] = /^(\S+) — (.+)\n([\s\S]*)$/.exec(part);
  return [id, {title, body:body.trim()}];
}));
export const GUIDE = {en:pagesOf('GUIDE_EN.md'), ja:pagesOf('GUIDE_JA.md')};
export function readGuide(path, locale) {
  const book = GUIDE[locale === 'ja' ? 'ja' : 'en'], id = path.slice('/guide/'.length);
  if (!id) return {data:{pages:[...book].map(([k, p]) => ({path:'/guide/' + k, title:p.title})), other_language:'query {"locale":"ja"} or {"locale":"en"}'}, isError:false};
  const page = book.get(id);
  return page ? {data:'# ' + page.title + '\n\n' + page.body, isError:false} : {data:{error:'NO_SUCH_PAGE', pages:[...book.keys()].map(k => '/guide/' + k)}, isError:true};
}
