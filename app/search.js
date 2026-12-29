"use strict";

function mountSearch(source, getFolders, getFolder, refresh) {
  const $ = id => document.getElementById(id);
  const button = $("whole-search"), input = $("query"), dialog = $("search-options");
  let job = null, options, hint = "";
  const defaults = {scope:"all",from:"",until:"",oldest:false};
  const pageSize = 50;
  button.hidden = !source.search;
  input.maxLength = 500;
  if (!source.search) input.placeholder = "Geladene E-Mails durchsuchen";

  function clear() {
    if (job) {
      job.controller.abort();
      job.session?.close();
      job = null;
    }
    hint = "";
    button.textContent = "Suchen";
  }
  function describe() {
    const selection = options.scope === "all" ? "Ganzes Postfach" :
      options.scope === "one" ? getFolder()?.name : "Mit Unterordnern";
    const year = options.from && options.from.slice(0,4);
    const range = year && options.from === year+"-01-01" && options.until === year+"-12-31" ? year : "Zeitraum";
    $("search-summary").textContent = selection + (options.from || options.until ? " · "+range : "");
    $("search-order").textContent = options.oldest ? "Älteste zuerst" : "Neueste zuerst";
  }
  function reset() {
    clear();
    options = {...defaults};
    input.value = "";
    describe();
  }
  reset();

  function inScope(rows,folder) {
    if (options.scope === "all") return rows;
    if (options.scope === "one") return [folder];
    const byId = new Map(rows.map(row => [row.id,row]));
    return rows.filter(row => {
      const visited = new Set();
      while (row && !visited.has(row)) {
        if (row.id === folder.id) return true;
        visited.add(row);
        row = byId.get(row.parent);
      }
      return false;
    });
  }

  function add(current,raw,row) {
    const parent = raw.parent_entryid || raw.props?.parent_entryid;
    const store = raw.store_entryid || raw.props?.store_entryid;
    if (store && store !== current.scope.storeId) throw Error("Falsches Postfach");
    const origin = !current.session ? row : current.byId.get(parent) ||
      {id:parent,storeId:current.scope.storeId,name:"Anderer Mailordner",kind:"folder"};
    const mail = VigMail.message(raw,origin);
    if (!mail.id || current.ids.has(mail.id)) return;
    current.ids.add(mail.id);
    current.matches.push({...mail,origin});
  }

  async function more() {
    const current = job;
    if (!current || current.loading || !current.pending.length) return;
    const valid = () => job === current;
    current.loading = true;
    const queue = current.pending.splice(0);
    const failed = [];
    current.failed = 0;
    refresh();
    try {
      if (source.checkSession) await source.checkSession();
      if (!valid()) return;
      async function run() {
        while (valid() && queue.length) {
          const task = queue.shift(), {row,start} = task;
          try {
            const {items,total,span} = await source.search(row,current.query,start,pageSize,current.session);
            if (!valid()) return;
            if (current.session && start === 0 && !items.length && !total) {
              // No indexed hit. Try the physical folders before reporting zero.
              current.session.close();
              current.session = null;
              current.direct = true;
              current.pending = current.rows.map(row => ({row,start:0}));
              current.retryDirect = true;
              return;
            }
            const known = Number.isSafeInteger(total) && total >= 0;
            const size = span > 0 && Number.isSafeInteger(span) ? span : items.length;
            if (known && size === 0 && start < total) throw Error("Leere Seite");
            for (const raw of items) add(current,raw,row);
            if (current.session) current.total = known ? total : null;
            if (known ? start + size < total : items.length >= pageSize) {
              current.pending.push({row,start:start + size});
            }
          } catch { failed.push(task); }
          if (valid() && queue.length % 8 === 0) refresh();
        }
      }
      await Promise.all([run(),run()]);
    } catch { failed.push(...queue); }
    finally {
      if (valid()) {
        current.loading = false;
        current.failed = failed.length;
        current.pending.push(...failed);
        if (current.session && current.failed) {
          current.session.close();
          current.session = null;
          current.direct = true;
          current.total = null;
          current.pending = current.rows.map(row => ({row,start:0}));
          current.retryDirect = true;
        }
        if (current.retryDirect) {
          current.retryDirect = false;
          more();
        } else {
          if (!current.pending.length) current.session?.close();
          if (!current.session) current.matches.sort((a,b) => (options.oldest ? 1 : -1)*((a.date || 0)-(b.date || 0)));
          button.textContent = "Suchen";
          refresh();
        }
      }
    }
  }

  async function search() {
    clear();
    const folder = getFolder();
    if (!folder || !source.search) return;
    let query;
    try { query = VigQuery.create(input.value,options); }
    catch (error) { hint = error.message; refresh(); return; }
    input.blur();
    $("scroll-list").scrollTop = 0;
    const folders = getFolders();
    const rows = inScope(folders.filter(f => !f.favoriteOnly),folder);
    if (!rows.length) { hint = "Kein durchsuchbarer Mailordner."; refresh(); return; }
    const scope = {...folder,id:options.scope === "all" ? folder.subtree : folder.id,recursive:options.scope !== "one"};
    const current = job = {matches:[],ids:new Set(),scope,query,rows,byId:new Map(rows.map(r => [r.id,r])),
      failed:0,loading:true,pending:[],controller:new AbortController()};
    button.textContent = "Abbrechen";
    refresh();
    if (source.beginSearch && scope.id && folder.searchFolders && !folder.publicStore) {
      try {
        const session = await source.beginSearch(scope,query,folders,current.controller.signal,count => {
          if (job === current) { current.found = count; refresh(); }
        });
        if (job !== current) { session.close(); return; }
        current.session = session;
      } catch {
        if (job !== current) return;
      }
    }
    current.loading = false;
    current.direct = !current.session && !!source.beginSearch;
    current.pending = (current.session ? [scope] : rows).map(row => ({row,start:0}));
    more();
  }

  function status(count,filter) {
    if (!job) return hint || "Mit „Suchen“ das Postfach durchsuchen. Auch ein Zeitraum allein genügt.";
    const prefix = job.direct ? "Ordnersuche · " : "";
    if (job.loading && !job.matches.length) return prefix + "Suche läuft …" + (job.found != null ? " " + job.found + " bisher" : "");
    const number = job.matches.length;
    const matched = filter === "all" ? "" : " · " + count + " im Filter";
    const countText = job.total > number && job.pending.length ? number + " von " + job.total : number;
    return prefix + countText + " Treffer" + matched + (job.failed ? " · Suche unvollständig" :
      job.loading ? " · Lade …" : job.pending.length ? " · Weitere verfügbar" : "");
  }

  button.onclick = () => {
    if (job?.loading) { clear(); hint = "Suche abgebrochen."; refresh(); }
    else search();
  };
  input.oninput = () => { clear(); $("scroll-list").scrollTop = 0; refresh(); };
  input.addEventListener("keydown",event => {
    if (source.search && event.key === "Enter" && !event.isComposing) { event.preventDefault(); search(); }
  });
  $("search-order").onclick = () => {
    options.oldest = !options.oldest;
    describe();
    if (job || input.value.trim() || options.from || options.until) search();
  };
  const yearSelect = $("search-year");
  const thisYear = new Date().getFullYear();
  for (let year=thisYear; year>=thisYear-40; year--) yearSelect.add(new Option(String(year),year));
  function displayDates() {
    $("search-dates").hidden = yearSelect.value !== "custom";
  }
  yearSelect.onchange = () => {
    const year = yearSelect.value;
    if (year !== "custom") {
      $("search-from").value = year && year+"-01-01";
      $("search-until").value = year && year+"-12-31";
    }
    displayDates();
  };
  $("search-summary").onclick = () => {
    const folder = getFolder();
    $("scope-one").textContent = folder?.name || "Aktueller Ordner";
    $("scope-one").disabled = $("scope-tree").disabled = !!folder?.favoriteOnly;
    $("search-scope").value = options.scope;
    $("search-from").value = options.from;
    $("search-until").value = options.until;
    const year = options.from.slice(0,4);
    yearSelect.value = !options.from && !options.until ? "" :
      options.from === year+"-01-01" && options.until === year+"-12-31" &&
      Number(year) <= thisYear && Number(year) >= thisYear-40 ? year : "custom";
    displayDates();
    $("search-error").textContent = "";
    dialog.showModal();
  };
  $("search-reset").onclick = () => {
    $("search-scope").value = "all";
    yearSelect.value = "";
    displayDates();
    $("search-from").value = $("search-until").value = "";
    $("search-error").textContent = "";
  };
  $("search-apply").onclick = () => {
    const next = {...options,scope:$("search-scope").value,from:$("search-from").value,until:$("search-until").value};
    if (next.from && next.until && next.from > next.until) {
      $("search-error").textContent = "Bitte den Zeitraum prüfen.";
      return;
    }
    options = next;
    describe();
    dialog.close();
    if (input.value.trim() || options.from || options.until) search();
    else { clear(); refresh(); input.focus(); }
  };
  return {reset,more,status,get active() { return job; },get pendingInput() {
    return !!hint || (!!source.beginSearch && !$("search-bar").hidden && !job);
  }};
}
