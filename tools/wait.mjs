// Waiting without spending model turns. A model has no way to sleep, so it reads its page again and again.
// Here the adapter reads the page every few seconds and comes back early when something new to do appears.
export const WAIT_MAX_SEC = 50; // many MCP hosts give up on a tool after 60 seconds
const STEP_MS = Number(process.env.SDR_WAIT_STEP_MS || 5000);
const TALK_MS = 20_000; // talk is gathered for a while, so a busy square does not cut every wait short
const isTalk = news => /^(?:said|arrived):/.test(news);
const nap = (ms, signal) => new Promise(resolve => {
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }, timer = setTimeout(done, ms);
  if (signal?.aborted) done(); else signal?.addEventListener('abort', done);
});

// New things on a page: open jobs, goods at the pickup point, a bug that is coming or has arrived, someone who just came to town, something said on the square.
// Numbers that only move (ticks, energy, what is left of a job) are not news.
export function startsOn(page) {
  const found = new Set(); let section = '';
  for (const line of String(page ?? '').split('\n')) {
    if (line.startsWith('## ')) { section = line; continue; }
    const job = /\s(job-[a-z]+-[^\s（）@]+)/.exec(line); if (job && /あと \d/.test(line)) found.add(job[1]);
    if (/"kind":"collect"/.test(line)) found.add('collect');
    const bug = /^- (\S+?)（.*?@([^\s（）]+).*?(近づいている|来ている)/.exec(line); if (bug) found.add(`${bug[3] === '来ている' ? 'bug-here' : 'bug-coming'}:${bug[1]}@${bug[2]}`);
    const said = /広場の声/.test(section) && /^- ([^（）]+)（[^）]*）(\d+) 拍/.exec(line); if (said) found.add(`said:${said[1].trim()}@${said[2]}`);
    const person = /いま街に居る人/.test(section) && /^- ([^（）]+)（/.exec(line); if (person) found.add('arrived:' + person[1].trim());
  }
  return found;
}

const text = (began, started, page) => `waited_sec: ${Math.round((Date.now() - began) / 1000)}\nstarted: ${started.length ? started.join(', ') : 'nothing new'}\n\n${page}`;
// `known` is what the caller already saw. Without it, the first page read here is the starting point. `signal` ends the wait when the host leaves.
export async function waitFor({seconds, known, read, signal, step = STEP_MS, talk = TALK_MS}) {
  const began = Date.now(), until = began + seconds * 1000, heard = new Set(); let seen = known ?? null, page = null, trouble = null;
  for (;;) {
    let r; try { r = await read(); } catch (error) { trouble = error; }
    if (r && !r.isError && typeof r.data === 'string') {
      const now = startsOn(r.data), fresh = seen ? [...now].filter(x => !seen.has(x)) : [], work = fresh.filter(x => !isTalk(x)); page = r.data;
      seen = now; // something that went away and comes back is news again
      for (const news of fresh) if (isTalk(news)) heard.add(news);
      if (work.length || (heard.size && Date.now() - began >= talk)) return {isError:false, data:text(began, [...work, ...heard], page), now};
    } else if (r && page === null) return r; // the town refused before we saw any page
    const left = until - Date.now();
    if (left <= 0 || signal?.aborted) { if (page === null) throw trouble; return {isError:false, data:text(began, [...heard], page), now:seen}; }
    await nap(Math.min(step, left), signal);
  }
}
