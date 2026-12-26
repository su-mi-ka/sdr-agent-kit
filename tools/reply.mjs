// One way to read a reply, for the town and the hub. Most routes answer JSON; a town sheet can answer plain text.
// Anything else (a proxy error page, a cut connection) becomes a short code instead of a misleading "invalid JSON body".
export async function readReply(response) {
  const text = await response.text(), type = response.headers.get('content-type') || '';
  if (response.ok && type.startsWith('text/plain')) return text;
  try { return JSON.parse(text); } catch { return {error:'UNREADABLE_REPLY', status:response.status}; }
}
