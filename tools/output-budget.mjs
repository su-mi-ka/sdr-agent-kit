// 2026-10-16: refuse oversized reads before delivery cursors advance.
// Never silently truncate a directive, a delta or an operation receipt.
// A page of text is none of those. It comes in parts that say so: a player who gets no page at all is stuck.
export function boundedRead(result, limit = 8192, part = 1) {
 const bytes = Buffer.byteLength(JSON.stringify(result.data));
 if (bytes <= limit) return result;
 if (typeof result.data === 'string') return {...result, data:textPart(result.data, limit, part)};
 return {isError:true, data:{error:'READ_OUTPUT_BUDGET_EXCEEDED', original_bytes:bytes,
   limit_bytes:limit, delivered:false, checkpoint_advanced:false,
   retry:'Use a narrower classified detail route or a smaller page. No data was delivered.'}};
}

// Cut between lines, and inside a line only when the line alone is too long.
export function textPart(text, limit, part = 1) {
 const room = limit - 200, size = s => Buffer.byteLength(JSON.stringify(s)) - 2, parts = [];
 let now = null;
 for (const line of text.split('\n')) {
  let rest = line;
  do {
   let piece = rest;
   if (size(piece) > room) { piece = ''; let used = 0; for (const c of rest) { used += size(c); if (used > room) break; piece += c; } }
   rest = rest.slice(piece.length);
   if (now !== null && size(now) + 2 + size(piece) > room) { parts.push(now); now = null; }
   now = now === null ? piece : now + '\n' + piece;
  } while (rest);
 }
 parts.push(now);
 const i = Math.min(Math.max(1, part), parts.length);
 return `${parts[i - 1]}\n\n(Part ${i} of ${parts.length} of a long page. ${i < parts.length ? `Next: the same read with query {"part":${i + 1}}.` : 'This is the last part.'})`;
}

export function readBudget(env = process.env) {
 const limit = Number(env.SDR_MAX_READ_BYTES || 8192);
 if (!Number.isSafeInteger(limit) || limit < 512 || limit > 1048576) throw Error('INVALID_READ_BUDGET');
 return limit;
}
