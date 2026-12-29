"use strict";

// One cache per running page and authenticated account. Keep only UTF-8
// payloads, never DOM nodes, original EML, files, raw headers or object URLs.
function createSessionCache(now = Date.now) {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const maxMail = 512 * 1024, budget = 5 * 1024 * 1024;
  const messages = new Map();
  let total = 0, page, generation = 0;
  function cutoff() {
    const current = new Date(now());
    const monthAgo = new Date(current);
    monthAgo.setDate(1);
    monthAgo.setMonth(monthAgo.getMonth()-1);
    monthAgo.setDate(Math.min(current.getDate(), new Date(current.getFullYear(),current.getMonth(),0).getDate()));
    return Math.max(+monthAgo,+current - 30*86400000);
  }
  function remove(key) {
    total -= messages.get(key).bytes.length;
    messages.delete(key);
  }
  function prune() {
    const min = cutoff();
    for (const [key,item] of messages) {
      if (item.expires <= now() || item.date < min || item.date > now()) remove(key);
    }
    if (page && page.expires <= now()) page = null;
  }
  function clear() {
    generation++;
    total = 0;
    messages.clear();
    page = null;
  }
  function mail(folder, row, formatted) {
    prune();
    const date = +row.date, revision = generation;
    if (!row.id || !folder.id || !folder.storeId || row.messageClass !== "IPM.Note" ||
        ["drafts","outbox"].includes(folder.kind) || (row.flags & 8) ||
        !(date >= cutoff() && date <= now()) || row.size > maxMail) return;
    const key = JSON.stringify([folder.storeId,folder.id,row.id,date,row.modified,row.size,formatted]);
    const found = messages.get(key);
    if (found) {
      messages.delete(key);
      messages.set(key,found);
      return {data:JSON.parse(decoder.decode(found.bytes))};
    }
    return {save(data) {
      if (revision !== generation || data.files?.length || data.attachments || date < cutoff() ||
          data.text.length + data.html.length > maxMail) return;
      const {html,text,replyTo,to,cc} = data;
      const bytes = encoder.encode(JSON.stringify({html,text,replyTo,to,cc,files:[],attachments:0}));
      if (bytes.length > maxMail) return;
      if (messages.has(key)) remove(key);
      while (total + bytes.length > budget || messages.size >= 32) remove(messages.keys().next().value);
      messages.set(key,{date,bytes,expires:now()+5*60000});
      total += bytes.length;
    }};
  }

  // At most the currently requested week or calendar month. Changing the
  // calendar or period evicts the old page, including its category palette.
  function calendar(book,start,end,force = false) {
    prune();
    const key = JSON.stringify([book.storeId,book.id,+start,+end]);
    const next = new Date(start);
    next.setMonth(next.getMonth()+1,1);
    if (!force && page?.key === key) return {data:JSON.parse(decoder.decode(page.bytes))};
    page = null;
    if (!(end > start) || (end-start > 8*86400000 && (start.getDate() !== 1 || +end !== +next))) return;
    const revision = generation;
    return {save(events) {
      if (generation !== revision || events.length > 2000) return;
      let chars = 0;
      for (const event of events) {
        chars += JSON.stringify(event).length;
        if (chars > 1024*1024) return;
      }
      const bytes = encoder.encode(JSON.stringify(events));
      if (bytes.length <= 1024*1024) page = {key,bytes,expires:now()+60000};
    }};
  }
  return {mail,calendar,clear,prune};
}

if (typeof module !== "undefined") module.exports = createSessionCache;
