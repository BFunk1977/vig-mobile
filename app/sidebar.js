"use strict";

// The server order and the actual parent/child hierarchy remain untouched.
// Use the depth-first sequence, including the mail model's cycle handling.
function mountSidebar(store, node, icon, choose, toggleFavorite, saveOrder) {
  const panel = document.getElementById("folders");
  const feedback = document.getElementById("sidebar-note");
  const saved = store.read("folders");
  const keys = name => new Set(Array.isArray(saved?.[name]) ?
    saved[name].filter(k => typeof k === "string" && /^[0-9a-f]{64}$/.test(k)) : []);
  const collapsed = keys("closed"), stars = toggleFavorite ? new Set() : keys("stars");
  let order = saveOrder ? [] : [...keys("order")], initialOrder;
  const cache = new Map();
  let selected, accounts, hideStars, sorting = false, remoteStars = [];
  function persist() {
    const data = {closed:[...collapsed]};
    if (!toggleFavorite) data.stars = [...stars];
    if (!saveOrder) data.order = order;
    if (!store.write("folders", data)) {
      feedback.textContent = "Browserspeicher gesperrt. Änderungen gelten bis zum Neuladen.";
      feedback.hidden = false;
    }
  }
  function key(parts) {
    const id = JSON.stringify(parts);
    if (!cache.has(id)) cache.set(id, store.id(parts));
    return cache.get(id);
  }
  async function prepare(rows) {
    await Promise.all(rows.map(async row => {
      [row.accountKey, row.folderKey] = await Promise.all([key([row.storeId]), key([row.storeId, row.id])]);
    }));
  }
  function button(css, label, symbol) {
    const control = node("button", css);
    if (label) control.setAttribute("aria-label", label);
    if (symbol) control.append(icon(symbol));
    return control;
  }
  function redraw(focusKey) {
    const top = panel.scrollTop;
    panel.replaceChildren();
    const favorites = new Map();
    for (const account of accounts) {
      for (const row of account.rows) if (stars.has(row.folderKey)) favorites.set(row.folderKey, row);
    }
    if (!sorting && !hideStars && (toggleFavorite ? remoteStars.length : favorites.size)) {
      const title = node("h2", "stars-title", "Favoriten");
      title.prepend(icon("star"));
      panel.append(title);
      if (toggleFavorite) {
        for (const row of remoteStars) panel.append(item(row, false, true));
      } else {
        for (const id of stars) if (favorites.has(id)) panel.append(item(favorites.get(id), false, true));
      }
    }
    const bar = node("div", "account-bar");
    bar.append(node("h2", "", "Postfächer"));
    if (sortable().length > 1) {
      const sort = button("account-sort");
      sort.textContent = sorting ? "Fertig" : "Sortieren";
      sort.setAttribute("aria-pressed", String(sorting));
      sort.onclick = async () => {
        if (sorting && saveOrder) {
          const next = sortable().map(a => a.sharedKey);
          if (next.some((k,i) => k !== initialOrder[i])) {
            feedback.hidden = true;
            panel.inert = true;
            try {
              // Preserve entries from desktop stores without visible mail folders.
              await saveOrder([...next,...order.filter(key => !next.includes(key))]);
            } catch {
              feedback.textContent = "Reihenfolge nicht bestätigt. Bitte Postfach aktualisieren.";
              feedback.hidden = false;
            } finally { panel.inert = false; }
            return;
          }
        }
        sorting = !sorting;
        if (sorting) initialOrder = sortable().map(a => a.sharedKey);
        redraw("sort");
      };
      sort.dataset.focus = "sort";
      bar.append(sort);
    }
    panel.append(bar);
    if (sorting) panel.append(node("p", "sort-hint", saveOrder ?
      "Freigegebene Postfächer verschieben. „Fertig“ speichert auch für den Desktop." :
      "Am Griff ziehen oder mit den Pfeilen verschieben."));
    for (const [index, account] of (sorting ? sortable() : accounts).entries()) {
      if (sorting) {
        panel.append(sortableRow(panel,node,icon,account.name,account.key,index,sortable().length,move,redraw));
        continue;
      }
      const header = toggle(account.key, account.name, "store-toggle");
      header.append(node("span", "ellipsis", account.name));
      panel.append(header);
      if (collapsed.has(account.key)) continue;
      let hiddenBelow = Infinity;
      for (const [i,row] of account.rows.entries()) {
        if (row.depth > hiddenBelow) continue;
        const branch = account.rows[i+1]?.depth > row.depth;
        panel.append(item(row, branch, false));
        hiddenBelow = branch && collapsed.has(row.folderKey) ? row.depth : Infinity;
      }
    }
    panel.scrollTop = top;
    if (focusKey) Array.from(panel.querySelectorAll("[data-focus]")).find(el =>
      el.dataset.focus === focusKey)?.focus({preventScroll:true});
  }
  function toggle(key, name, css) {
    const open = !collapsed.has(key);
    const control = button(css, name + (open ? " zuklappen" : " aufklappen"), "down");
    control.setAttribute("aria-expanded", String(open));
    control.dataset.focus = key;
    control.onclick = () => {
      if (open) collapsed.add(key);
      else collapsed.delete(key);
      persist();
      redraw(key);
    };
    return control;
  }
  function item(row, branch, favorite) {
    const line = node("div", "folder-line");
    const id = row.folderKey;
    line.dataset.depth = favorite ? 0 : Math.min(row.depth, 3);
    if (branch) line.append(toggle(id, row.name, "branch"));
    const open = button("folder-open");
    if (!branch) open.append(icon(document.getElementById(row.kind)?.localName === "symbol" ? row.kind : "folder"));
    const text = node("span", "folder-text");
    text.append(node("span", "ellipsis", row.name));
    if (favorite && accounts.length > 1) text.append(node("small", "ellipsis", row.store));
    open.append(text);
    if (row.unread) open.append(node("small", "folder-count", String(row.unread)));
    open.setAttribute("aria-current", row === selected ? "page" : "false");
    open.onclick = () => choose(row);
    line.append(open);
    if (!hideStars && !row.favoriteOnly) {
      const active = toggleFavorite ? !!row.desktopFavorite : stars.has(id);
      const star = button("folder-star", row.name + (active ? " aus Favoriten entfernen" : " zu Favoriten hinzufügen"), "star");
      star.setAttribute("aria-pressed", String(active));
      star.dataset.focus = "star-" + id;
      star.onclick = async () => {
        if (toggleFavorite) {
          feedback.hidden = true;
          star.disabled = true;
          try {
            await toggleFavorite(row, !active);
          } catch {
            feedback.textContent = "Favorit nicht bestätigt. Bitte Postfach aktualisieren.";
            feedback.hidden = false;
          } finally { star.disabled = false; }
          return;
        }
        if (active) stars.delete(id);
        else stars.add(id);
        persist();
        redraw(star.dataset.focus);
      };
      line.append(star);
    }
    return line;
  }
  function sortable() {
    return saveOrder ? accounts.filter(a => a.sharedKey) : accounts;
  }
  function move(from, to) {
    const rows = sortable();
    if (from === to || to < 0 || to >= rows.length) return;
    const account = rows[from];
    const start = accounts.indexOf(account), end = accounts.indexOf(rows[to]);
    accounts.splice(start, 1);
    accounts.splice(end, 0, account);
    if (!saveOrder) {
      order = accounts.map(a => a.key);
      persist();
    }
    redraw(account.key);
  }
  function render(rows, current, hidden, serverOrder) {
    selected = current;
    hideStars = hidden;
    sorting = false;
    remoteStars = rows.filter(row => row.desktopFavorite).sort((a,b) => a.favoriteIndex - b.favoriteIndex);
    const byKey = new Map();
    for (const row of rows) {
      if (row.favoriteOnly) continue;
      if (!byKey.has(row.accountKey)) byKey.set(row.accountKey, {key:row.accountKey, sharedKey:row.sharedKey, name:row.store, rows:[]});
      byKey.get(row.accountKey).rows.push(row);
    }
    if (saveOrder) order = serverOrder;
    const rank = new Map(order.map((k,i) => [k,i]));
    function position(account) {
      if (!saveOrder) return rank.get(account.key) ?? order.length;
      if (account.rows[0].primary) return -1;
      if (account.rows[0].publicStore) return order.length + 1;
      return rank.get(account.sharedKey) ?? order.length;
    }
    accounts = [...byKey.values()].sort((a,b) => position(a) - position(b));
    redraw();
  }
  return { prepare, render, clear() {
    cache.clear();
    collapsed.clear();
    stars.clear();
    accounts = order = remoteStars = initialOrder = [];
    selected = null;
    panel.replaceChildren();
  } };
}

// The two drawers use the same fixed-height rows and touch interaction.
function sortableRow(panel, node, icon, nameText, key, index, count, move, redraw) {
  const line = node("div", "sort-row");
  const handle = node("span", "sort-grip");
  handle.append(icon("grip"));
  const name = node("span", "ellipsis", nameText);
  name.tabIndex = -1;
  name.dataset.focus = key;
  line.append(handle, name);
  for (const delta of [-1,1]) {
    const arrow = node("button","sort-step");
    arrow.setAttribute("aria-label", nameText + (delta === 1 ? " nach unten" : " nach oben"));
    arrow.append(icon("down"));
    arrow.disabled = index+delta < 0 || index+delta >= count;
    if (delta < 0) arrow.firstChild.classList.add("up");
    arrow.onclick = () => move(index, index+delta);
    line.append(arrow);
  }
  let drag;
  handle.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = { id:e.pointerId, y:e.clientY, top:panel.scrollTop, target:index, rows:[...panel.querySelectorAll(".sort-row")] };
    line.classList.add("moving");
  };
  handle.onpointermove = e => {
    if (e.pointerId !== drag?.id) return;
    const rect = panel.getBoundingClientRect();
    if (e.clientY < rect.top + 32) panel.scrollTop -= 12;
    if (e.clientY > rect.bottom - 32) panel.scrollTop += 12;
    const distance = e.clientY - drag.y + panel.scrollTop - drag.top;
    const height = line.offsetHeight;
    drag.target = Math.max(0, Math.min(drag.rows.length-1, index + Math.round(distance/height)));
    drag.rows.forEach((row,i) => {
      const shift = i === index ? distance : i > index && i <= drag.target ? -height : i < index && i >= drag.target ? height : 0;
      row.style.transform = "translateY(" + shift + "px)";
    });
  };
  handle.onpointerup = e => {
    if (e.pointerId !== drag?.id) return;
    const target = drag.target;
    drag = null;
    if (index !== target) requestAnimationFrame(() => { if (line.isConnected) move(index, target); });
    else redraw();
  };
  handle.onlostpointercapture = () => { if (drag) { drag = null; redraw(); } };
  return line;
}
