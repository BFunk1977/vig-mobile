"use strict";

// Profiles belong to the selected mailbox. A fixed target is a hash scoped
// to the account and store. Never infer a replacement from a folder name.
function mailGestures(node, icon, perform, save, notice) {
  const $ = id => document.getElementById(id);
  const setup = $("swipe-setup");
  const actionWidth = 102;
  const suggested = {left:"move", right:"read"};
  const labels = {move:"Verschieben in …", read:"Gelesen / ungelesen", flag:"Kennzeichnen",
    wastebasket:"Papierkorb", archive:"Archivieren", none:"Keine Aktion"};
  let accounts = new Map(), active, profiles = {}, open, dragging, configuring = false;

  function configure(rows, current, values) {
    close();
    profiles = values || {};
    active = current?.accountKey;
    accounts = new Map();
    for (const row of rows) {
      if (row.favoriteOnly) continue;
      if (!accounts.has(row.accountKey)) accounts.set(row.accountKey, {name:row.store, rows:[], byId:new Map()});
      const account = accounts.get(row.accountKey);
      account.rows.push(row);
      account.byId.set(row.folderKey, row);
    }
    for (const account of accounts.values()) {
      account.choices = ["move","read","flag"];
      for (const kind of ["wastebasket","archive"]) {
        if (account.rows.some(row => row.kind === kind)) account.choices.push(kind);
      }
      account.choices.push("none");
      account.paths = new Map();
      const path = [];
      for (const row of account.rows) {
        path.length = row.depth;
        path.push(row.name);
        if (!["sent","drafts","outbox","wastebasket","archive"].includes(row.kind)) {
          account.paths.set("to:" + row.folderKey, path.join(" / "));
        }
      }
    }
  }

  function fields(container, initial, changed, only = null) {
    let next = {...initial};
    let key = only || (accounts.has(active) ? active : accounts.keys().next().value);
    const panel = node("div", "gesture-pair");
    if (!key || !accounts.has(key)) {
      container.append(node("p", "", "Kein Postfach verfügbar."));
      return;
    }
    if (!only && accounts.size > 1) {
      const account = node("select", "gesture-account");
      account.setAttribute("aria-label", "Postfach für Wischgesten");
      for (const [id, info] of accounts) account.add(new Option(info.name, id, false, id === key));
      account.onchange = () => { key = account.value; draw(); };
      container.append(account);
    }
    container.append(panel);
    function draw() {
      const account = accounts.get(key);
      const pair = {...(next[key] || suggested)};
      panel.replaceChildren();
      for (const side of ["left","right"]) {
        const label = node("label", "gesture-" + side);
        const title = node("span", "", side === "left" ? "Nach links" : "Nach rechts");
        title.prepend(icon("back"));
        const select = node("select");
        select.id = (only ? "setup-" : "pref-swipe-") + side;
        for (const id of account.choices) select.add(new Option(labels[id], id));
        if (account.paths.size) {
          const group = node("optgroup");
          group.label = "Direkt in Ordner";
          for (const [id,name] of account.paths) group.append(new Option(name, id));
          select.append(group);
        }
        select.value = pair[side];
        if (select.selectedIndex === -1) {
          const missing = new Option("Ziel fehlt · Neu wählen", "", false, true);
          missing.disabled = true;
          select.add(missing);
        }
        select.onchange = () => {
          pair[side] = select.value;
          next = {...next, [key]:{...pair}};
          changed(next);
        };
        label.append(title, select);
        panel.append(label);
      }
      if (!only && !next[key]) {
        const use = node("button", "use-swipes", "Vorschläge übernehmen");
        use.onclick = () => { next = {...next, [key]:{...pair}}; changed(next); draw(); };
        panel.append(use);
      }
      if (!only) panel.append(node("p", "", "Wischen blendet die Aktion ein. Erst Antippen führt sie aus."));
    }
    draw();
  }

  function firstSwipe() {
    if (configuring || setup.open || !accounts.has(active)) return;
    const key = active;
    const form = $("swipe-fields");
    const button = $("swipe-save");
    let draft = {...profiles, [key]:{...(profiles[key] || suggested)}};
    $("swipe-account").textContent = accounts.get(key).name;
    $("swipe-error").hidden = true;
    form.replaceChildren();
    fields(form, draft, updated => { draft = updated; }, key);
    button.onclick = async () => {
      if (configuring || !setup.open || key !== active) return;
      if (Array.from(form.querySelectorAll("select")).some(el => !el.value)) {
        $("swipe-error").textContent = "Bitte wähle für beide Richtungen eine verfügbare Aktion.";
        $("swipe-error").hidden = false;
        return;
      }
      configuring = button.disabled = form.inert = true;
      try {
        const stored = await save(draft);
        if (!setup.open) return;
        setup.close();
        notice(stored ? "Wischgesten gespeichert" : "Wischgesten gelten bis zum Neuladen.");
      } catch {
        $("swipe-error").textContent = "Speichern nicht bestätigt. Bitte Einstellungen neu laden.";
        $("swipe-error").hidden = false;
      } finally { configuring = button.disabled = form.inert = false; }
    };
    setup.showModal();
  }
  setup.onclose = () => {
    $("swipe-account").textContent = "";
    $("swipe-fields").replaceChildren();
    $("swipe-save").onclick = null;
  };

  function resolve(side, mail, folder) {
    const account = accounts.get(folder.accountKey);
    if (!account || folder.favoriteOnly) return null;
    const action = profiles[folder.accountKey]?.[side];
    if (!action) return {type:"setup", symbol:"gear", label:"Einrichten"};
    if (action === "none") return null;
    if (action === "read") {
      if (["drafts","sent","outbox"].includes(folder.kind) || mail.flags === null) return null;
      return {type:action, symbol:"envelope", label:mail.unread ? "Gelesen" : "Ungelesen"};
    }
    if (action === "flag") return {type:action, symbol:"flag", label:mail.flag ? "Entmarkieren" : "Markieren"};
    if (action === "move") return {type:action, symbol:"folder", label:"Verschieben"};
    const fixed = action.startsWith("to:");
    const target = fixed ? account.byId.get(action.slice(3)) : account.rows.find(row => row.kind === action);
    if (!target || (fixed && !account.paths.has(action))) return {type:"setup", symbol:"gear", label:"Neu wählen"};
    if (target.id === folder.id) return null;
    return {type:fixed ? "target" : action, symbol:fixed ? "folder" : action,
      label:fixed ? target.name : labels[action], target};
  }

  function close() {
    dragging = null;
    if (!open) return;
    open.classList.remove("revealed", "dragging");
    open.querySelector(".row").style.transform = "";
    for (const control of open.querySelectorAll(".swipe-action")) control.hidden = true;
    open = null;
  }
  function wrap(button, mail, folder) {
    const box = node("div", "swipe");
    box.style.setProperty("--action-width", actionWidth + "px");
    const controls = {};
    for (const side of ["left","right"]) {
      const choice = resolve(side, mail, folder);
      if (!choice) continue;
      const control = node("button", "swipe-action swipe-" + side + " " + choice.type);
      control.append(icon(choice.symbol), node("span", "ellipsis", choice.label));
      if (choice.target) control.setAttribute("aria-label", "Verschieben in " + choice.target.name);
      control.hidden = true;
      function activate() {
        // Only a tap on the action exposed by a completed swipe confirms it.
        if (open !== box || !box.classList.contains("revealed") || control.hidden) return;
        close();
        if (choice.type === "setup") firstSwipe();
        else perform(mail, choice.target ? "move" : choice.type, choice.target,
          {trashConfirmed: choice.type === "wastebasket"});
      }
      control.onclick = activate; // Keyboard, assistive technology and mouse.
      // Some mobile browsers omit click for a quick tap following a drag.
      // Require a separate touch on the revealed button and consume its click.
      let tap, started;
      control.addEventListener("touchstart", event => {
        started = event.timeStamp;
        tap = event.touches.length === 1 && open === box && box.classList.contains("revealed")
          ? event.touches[0] : null;
      }, {passive:true});
      const withinTap = point => tap && point && tap.identifier === point.identifier &&
        Math.hypot(point.clientX - tap.clientX, point.clientY - tap.clientY) <= 12;
      control.addEventListener("touchmove", event => {
        if (event.touches.length !== 1 || !withinTap(event.touches[0])) tap = null;
      }, {passive:true});
      control.addEventListener("touchcancel", () => { tap = null; });
      control.addEventListener("touchend", event => {
        if (event.cancelable) event.preventDefault();
        const valid = !event.touches.length && event.timeStamp - started < 650 && withinTap(event.changedTouches[0]);
        tap = null;
        if (valid) activate();
      }, {passive:false});
      controls[side] = control;
      box.append(control);
    }
    box.append(button);
    let suppress = false;
    button.addEventListener("click", event => {
      if (suppress || open) {
        event.stopImmediatePropagation();
        event.preventDefault();
        if (!suppress) close();
        suppress = false;
      }
    }, true);
    button.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || event.clientX < 16 || event.clientX > innerWidth - 16) return;
      suppress = false;
      if (open !== box) close();
      dragging = {id:event.pointerId, x:event.clientX, y:event.clientY, dx:0, started:false};
    };
    button.onpointermove = event => {
      if (event.pointerId !== dragging?.id) return;
      const dx = event.clientX - dragging.x;
      const dy = event.clientY - dragging.y;
      if (!dragging.started) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.4) { dragging = null; return; }
        button.setPointerCapture(event.pointerId);
        box.classList.remove("revealed");
        box.classList.add("dragging");
        suppress = dragging.started = true;
      }
      open = box;
      const side = dx < 0 ? "left" : "right";
      for (const [dir, control] of Object.entries(controls)) control.hidden = side !== dir;
      dragging.dx = controls[side] ? dx : 0;
      button.style.transform = "translateX(" + Math.max(-actionWidth, Math.min(dragging.dx, actionWidth)) + "px)";
    };
    function finish(event) {
      if (event.pointerId !== dragging?.id) return;
      const {dx,started} = dragging;
      dragging = null;
      if (!started) return;
      box.classList.remove("dragging");
      if (event.type === "pointercancel" || Math.abs(dx) < 52) return close();
      const choice = controls[dx < 0 ? "left" : "right"];
      if (choice.classList.contains("setup")) {
        close();
        firstSwipe();
      } else {
        box.classList.add("revealed");
        button.style.transform = "translateX(" + Math.sign(dx) * actionWidth + "px)";
      }
    }
    button.onpointerup = button.onpointercancel = finish;
    return box;
  }
  document.addEventListener("pointerdown", event => {
    if (open && !open.contains(event.target)) close();
  });
  $("scroll-list").addEventListener("scroll", close);
  return { wrap, close, configure, fields, get active() { return !!(dragging || open); }, clear() {
    close();
    accounts.clear();
    active = null;
    profiles = {};
    if (setup.open) setup.close();
    setup.onclose();
  } };
}
