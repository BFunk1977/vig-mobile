"use strict";

const VigCalendar = (() => {
  const providers = {
    own:"5494a1c0297f101ba58708002b2a2517", shared:"9eb4770074e411ce8c5e00aa004254e2",
    public:"78b2fa70aff711cd9bc800aa002fc45a"
  };
  function folders(stores) {
    return stores.flatMap(store => {
      const result = new Map(), props = store.props || {};
      const preferred = props.default_folder_calendar, provider = props.mdb_provider?.toLowerCase();
      function add(id,item) {
        const p = item?.props || {};
        result.set(id, {id,storeId:store.store_entryid,canonical:item?.store_entryid,
          name:p.display_name || "Kalender",label:props.display_name || props.mailbox_owner_name || "Postfach",
          primary:provider === providers.own, shared:provider === providers.shared, publicStore:provider === providers.public,
          rights:p.rights,access:p.access,trash:props.default_folder_wastebasket});
      }
      function visit(items) {
        for (const item of items || []) {
          const id = item.entryid || item.props?.entryid;
          if (id && (id === preferred || /^IPF\.Appointment(?:\.|$)/i.test(item.props?.container_class))) add(id,item);
          visit(item.folders?.item);
        }
      }
      visit(store.folders?.item);
      if (preferred && !result.has(preferred)) add(preferred);
      return [...result.values()].sort((a,b) => Number(b.id === preferred) - Number(a.id === preferred));
    });
  }

  // The folder's PR_RIGHTS covers creation. Only a specific appointment's
  // PR_ACCESS can distinguish e.g. edit-own from edit-all on a shared calendar.
  function permits(book, action, item) {
    if (!book || (!book.primary && !book.shared && !book.publicStore) || book.favoriteOnly) return false;
    const bit = (value,mask) => /^\d+$/.test(String(value)) && Number(value) <= 0xffffffff && !!(Number(value) & mask);
    if (action === "create") {
      if (book.rights != null) return bit(book.rights,2);
      if (book.access != null) return bit(book.access,16);
      return !!book.primary;
    }
    if (!item || item.recurring || item.basedate || item.is_exception || item.meeting ||
        (action !== "edit" && action !== "delete")) return false;
    if (action === "delete" && !book.primary && (!book.trash || book.trash === book.id)) return false;
    if (item.access == null) return !!book.primary;
    return bit(item.access,action === "edit" ? 1 : 4);
  }

  function shift(day, n) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
  }
  function monthRange(day, weekStart = 1) {
    const first = new Date(day.getFullYear(), day.getMonth(), 1);
    const start = shift(first, -((first.getDay() + 7 - weekStart) % 7));
    const last = new Date(day.getFullYear(), day.getMonth() + 1, 0);
    return [start, shift(last, 7 - (last.getDay() + 7 - weekStart) % 7)];
  }
  // Match the supplied defaults and German translations. A saved mailbox
  // list (including an empty one) always wins over built-in defaults.
  const defaults = [
    ["Red","Rot","#e40023",6],["Orange","Orange","#f99406",2],["Yellow","Gelb","#f7ca17",4],
    ["Green","Grün","#5ab556",3],["Blue","Blau","#0f70bd",5],["Purple","Lila","#912887",1],
    ["Important","Wichtig","#F4B7B5"],["Work","Arbeit","#B6CAE9"],["Personal","Persönlich","#D9E9B6"],
    ["Holiday","Feiertag","#EBDA6C"],["Required","Erforderlich","#E9DAB6"],["Travel Required","Reisen erforderlich","#B6DDE9"],
    ["Preparation Required","Vorbereitung erforderlich","#B6B6E9"],["Birthday","Geburtstag","#DCB6E9"],
    ["Special Date","Besonderes Datum","#E9BBB6"],["Phone Interview","Telefoninterview","#C1E9B6"]
  ];
  const keyOf = name => name.trim().normalize("NFC").toLowerCase();
  // OlCategoryColor, in the order of the installed CategoryList palette.
  const outlook = ["d6252e","f06c15","ffca4c","fffe3d","4ab63f","40bd95","859a52","3267b8",
    "613db4","a34e78","c4ccdd","8c9cbd","c4c4c4","a5a5a5","1c1c1c","af1e25","b14f0d",
    "ab7b05","999400","35792b","2e7d64","5f6c3a","2a5191","50328f","82375f"];
  function colorValue(value) {
    const raw = String(value ?? "").trim();
    if (/^#?[0-9a-f]{6}$/i.test(raw)) return "#" + raw.replace(/^#/,"");
    if (/^\d{1,2}$/.test(raw) && outlook[Number(raw)]) return "#" + outlook[Number(raw)];
    return "#BDC3C7";
  }
  function ink(color) {
    const rgb = color.slice(1).match(/../g).map(hex=>{
      const c = parseInt(hex,16)/255;
      return c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
    });
    return .2126*rgb[0] + .7152*rgb[1] + .0722*rgb[2] > .179 ? "#000000" : "#ffffff";
  }
  function palette(items) {
    const colors = new Map();
    for (const item of items ?? defaults.map(([_,name,color,standardIndex])=>({name,color,standardIndex}))) {
      const raw = item?.name ?? item?.category;
      const name = typeof raw === "string" && raw.trim();
      if (!name) continue;
      const color = colorValue(item.color);
      colors.set(keyOf(name), {name, color, standardIndex:Number(item.standardIndex)});
    }
    // CategoryList localizes the master list, while appointment keywords
    // and old appointment labels may retain the untranslated names.
    for (const [en,de] of defaults) {
      const a = keyOf(en), b = keyOf(de);
      if (colors.has(a) && !colors.has(b)) colors.set(b,colors.get(a));
      if (colors.has(b) && !colors.has(a)) colors.set(a,colors.get(b));
    }
    return colors;
  }

  function weekStart(day, first) {
    return shift(day, -((day.getDay() + 7 - first) % 7));
  }

  // Clip each occurrence to its local calendar day. Pack intersecting
  // intervals side by side, allowing a minimum touch height for short events.
  function timedSlots(events, day) {
    const next = shift(day,1), minutes = d => d.getHours()*60 + d.getMinutes();
    const slots = events.filter(event=>!event.allDay && occurs(event,day)).map(event=>{
      const start = event.start < day ? 0 : minutes(event.start);
      const end = event.end >= next ? 1440 : minutes(event.end);
      const top = Math.min(start,1410);
      return {event,top,bottom:Math.max(top+30,end)};
    }).sort((a,b)=>a.top-b.top || b.bottom-a.bottom);
    let ends = [], group;
    for (const slot of slots) {
      if (!ends.length || ends.every(end=>end <= slot.top)) {
        group = {columns:0};
        ends = [];
      }
      const free = ends.findIndex(end=>end <= slot.top);
      slot.column = free === -1 ? ends.length : free;
      ends[slot.column] = slot.bottom;
      group.columns = ends.length;
      slot.group = group;
    }
    return slots;
  }
  function categories(p, colors) {
    // Conversion::mapMAPI2XML joins the keywords with "; ". Legacy labels
    // go last, because the last category determines the appointment colour.
    const names = Array.isArray(p.categories) ? [...p.categories] :
      typeof p.categories === "string" ? p.categories.split(";") : [];
    const flag = Number(p.flag_icon);
    if (Number(p.flag_status) === 2 && flag >= 1 && flag < 6) {
      const match = [...colors.values()].find(c => c.standardIndex === flag);
      if (match && !names.some(name=>typeof name === "string" && keyOf(name) === keyOf(match.name))) names.push(match.name);
    }
    const labels = ["", "IMPORTANT", "WORK", "PERSONAL", "HOLIDAY", "REQUIRED", "TRAVEL REQUIRED",
      "PREPARATION REQUIRED", "BIRTHDAY", "SPECIAL DATE", "PHONE INTERVIEW"];
    if (Number.isInteger(Number(p.label))) names.push(labels[Number(p.label)]);
    const unique = new Map();
    for (const value of names) {
      if (typeof value !== "string" || !value.trim()) continue;
      const name = value.trim(), key = keyOf(name);
      const category = colors.get(key) || {name, color:"#BDC3C7"};
      const canonical = keyOf(category.name);
      unique.delete(canonical);
      unique.set(canonical,category);
    }
    return [...unique.values()];
  }

  function normalize(record, colors = new Map()) {
    const p = record.props || {};
    const start = new Date(Number(p.startdate) * 1000);
    let end = new Date(Number(p.duedate) * 1000);
    if (!Number.isFinite(+start) || !Number.isFinite(+end) || end < start) return null;
    // A whole-day appointment may cross a DST change.
    if (p.alldayevent && +end > +start) end = shift(start, Math.max(1, Math.round((end - start) / 86400000)));
    return {
      start, end, title: p.subject || "Ohne Betreff", location: p.location || "", categories:categories(p, colors),
      allDay: !!p.alldayevent, recurring: !!(p.recurring || p.basedate || p.is_exception), access:p.access,
      id: record.entryid || p.entryid, meeting:!!p.meeting, body:p.body || p.body_preview || "",
      reminder: typeof p.reminder === "boolean" ? (p.reminder ? p.reminder_minutes ?? 0 : null) : p.reminder
    };
  }
  function occurs(event, day) {
    return event.start < shift(day, 1) && (event.end > day || +event.start === +day);
  }
  function mount(source, node, notice, store, icon) {
    const $ = id => document.getElementById(id);
    let clock, date, prefs, colors = new Map();
    const full = new Intl.DateTimeFormat("de-DE", { dateStyle: "full" });
    const shortDate = new Intl.DateTimeFormat("de-DE",{day:"numeric",month:"short",year:"numeric"});
    const month = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" });
    let selected = shift(new Date(), 0), available = [], active, events = [];
    let request = 0, range, status = "", view = "month";
    const dialog = $("event-dialog");
    const text = event => event.allDay ? "Ganztägig" : clock.format(event.start) + " – " + clock.format(event.end);

    function configure(next, timeFormat, dateFormat) {
      if (prefs?.month !== next.month) view = next.month === "agenda" ? "agenda" : next.month ? "month" : "week";
      prefs = next;
      clock = timeFormat;
      date = dateFormat;
      $("weekdays").replaceChildren(...Array.from({ length: 7 }, (_,i) => {
        const d = (prefs.week_start + i) % 7;
        return node("span", prefs.working_days.includes(d) ? "workday" : "", VigSettings.weekdays[d].slice(0,2));
      }));
    }

    const panel = $("calendars");
    const hidden = new Set();
    let calendarStore, order = [], sorting = false, expanded = false;
    const visible = () => available.filter(book=>!hidden.has(book.key));
    const label = book => book.name + " · " + book.label;
    async function prepare(stores) {
      const books = folders(stores);
      const byId = new Map(stores.map(s=>[s.store_entryid,s.props || {}]));
      const primary = stores.find(s=>s.props?.mdb_provider?.toLowerCase() === providers.own);
      const owner = primary?.props?.mailbox_owner_entryid;
      const storage = calendarStore || (typeof owner === "string" && /^[a-f0-9]+$/i.test(owner)
        ? await VigSettings.storage(source,owner.toLowerCase()) : store);
      const current = !calendarStore && storage.read("calendars-v2");
      const saved = current || (!calendarStore && store.read("calendars"));
      const migrate = saved && !current;
      const migration = new Map();
      await Promise.all(books.map(async book => {
        // Only presentation preferences use stable identities. All reads and
        // writes still use the current hierarchy's IDs and permissions.
        const props = byId.get(book.storeId);
        const mailbox = book.primary ? ["own"] :
          book.shared && typeof props.user_name === "string" && props.user_name ? ["shared",props.user_name.toLowerCase()] :
          book.shared && props.mailbox_owner_entryid ? ["owner",props.mailbox_owner_entryid] :
          ["store",props.subtree_entryid || book.canonical || book.storeId];
        const folder = book.id === props.default_folder_calendar ? ["default"] : ["folder",book.id];
        book.key = await storage.id(["calendar",mailbox,folder]);
        if (migrate) migration.set(await store.id(["calendar",book.storeId,book.id]),book.key);
      }));
      if (!calendarStore) {
        calendarStore = storage;
        const keys = field => Array.isArray(saved?.[field]) ?
          saved[field].filter(key=>typeof key === "string" && /^[a-f0-9]{64}$/.test(key))
            .map(key=>migration.get(key) || key) : [];
        order = keys("order");
        for (const key of keys("hidden")) hidden.add(key);
        if (migrate) saveSelection();
      }
      return books;
    }
    function setFolders(books) {
      const rank = new Map(order.map((key,i)=>[key,i]));
      available = books.sort((a,b)=>(rank.get(a.key) ?? order.length) - (rank.get(b.key) ?? order.length));
      const rows = visible();
      const next = rows.find(c => c.key === active?.key) || rows[0];
      if (next?.storeId !== active?.storeId || next?.id !== active?.id) {
        request++;
        events = [];
        range = null;
      }
      active = next;
    }
    function saveSelection() {
      const ok = calendarStore.write("calendars-v2",{order,hidden:[...hidden]});
      if (!ok) {
        $("sidebar-note").textContent = "Browserspeicher gesperrt. Änderungen gelten bis zum Neuladen.";
        $("sidebar-note").hidden = false;
      }
    }
    function persist() {
      order = available.map(book=>book.key);
      saveSelection();
    }
    function move(from,to) {
      const rows = visible();
      if (!rows[from] || !rows[to] || from === to) return;
      const [moved] = rows.splice(from,1);
      rows.splice(to,0,moved);
      let i = 0;
      available = available.map(book=>hidden.has(book.key) ? book : rows[i++]);
      persist();
      drawer(moved.key);
    }
    function toggle(book) {
      if (hidden.has(book.key)) hidden.delete(book.key);
      else hidden.add(book.key);
      persist();
      const previous = active;
      setFolders(available);
      if (previous !== active) load();
      drawer();
    }
    function pickerRow(book, concealed) {
      const line = node("div","calendar-line");
      const choose = node("button","calendar-open");
      const copy = node("span");
      copy.append(node("strong","",book.name),node("small","",book.label));
      choose.append(icon("cal"),copy);
      choose.setAttribute("aria-current",book === active ? "page" : "false");
      choose.onclick = () => {
        if (concealed) {
          hidden.delete(book.key);
          persist();
        }
        active = book;
        $("drawer").close();
        load();
      };
      const eye = node("button","calendar-eye");
      const action = concealed ? " einblenden" : " ausblenden";
      eye.setAttribute("aria-label",label(book)+action);
      eye.title = concealed ? "Einblenden" : "Ausblenden";
      eye.append(icon(concealed ? "eye-off" : "eye"));
      eye.onclick = () => toggle(book);
      line.append(choose,eye);
      return line;
    }
    function drawer(focusKey) {
      const top = panel.scrollTop, rows = visible();
      const others = available.filter(book=>hidden.has(book.key));
      const bar = node("div","account-bar");
      bar.append(node("h2","","Kalender"));
      if (rows.length > 1) {
        const sort = node("button","calendar-sort",sorting ? "Fertig" : "Sortieren");
        sort.setAttribute("aria-pressed",String(sorting));
        sort.onclick = () => { sorting = !sorting; drawer(); panel.querySelector(".calendar-sort").focus(); };
        bar.append(sort);
      }
      panel.replaceChildren(bar);
      if (sorting) panel.append(node("p","sort-hint","Am Griff ziehen oder mit den Pfeilen verschieben."));
      rows.forEach((book,index) => panel.append(sorting ?
        sortableRow(panel,node,icon,label(book),book.key,index,rows.length,move,drawer) : pickerRow(book,false)));
      if (others.length && !sorting) {
        const details = node("details","hidden-calendars");
        details.open = expanded || !rows.length;
        const summary = node("summary","","Ausgeblendet (" + others.length + ")");
        details.append(summary,...others.map(book=>pickerRow(book,true)));
        details.ontoggle = () => { if (details.isConnected) expanded = details.open; };
        panel.append(details);
      }
      panel.scrollTop = top;
      if (focusKey) Array.from(panel.querySelectorAll("[data-focus]")).find(el=>el.dataset.focus===focusKey)?.focus({preventScroll:true});
    }
    $("calendar-menu").onclick = () => {
      $("folders").hidden = true;
      panel.hidden = false;
      sorting = expanded = false;
      drawer();
      $("drawer").showModal();
      panel.scrollTop = 0;
    };

    const allowed = (action,event) => !!source.saveEvent && !!active &&
      (!source.checkSession || permits(active,action,event?.original?.props || event));
    let busy = false;
    async function commit(event, values, start) {
      if (busy || !allowed(!event ? "create" : values ? "edit" : "delete",event)) return;
      const book = active;
      busy = true;
      $("event-body").inert = true;
      try {
        await source.saveEvent(event?.id,values,book,event?.original);
        if (!prefs || active !== book) return;
        if (start) selected = shift(new Date(start),0);
        dialog.close();
        load(true);
        notice(values ? "Termin gespeichert" : "Termin entfernt");
      } catch {
        if (prefs) $("event-body").append(node("p","danger","Änderung nicht bestätigt. Bitte Kalender aktualisieren und Termin neu öffnen."));
      } finally {
        busy = false;
        $("event-body").inert = false;
      }
    }
    function edit(event) {
      $("event-label").textContent = event ? "Termin bearbeiten" : "Neuer Termin";
      const body = $("event-body");
      body.replaceChildren(node("p", "note", source.checkSession ? active.label + " · " + active.name :
        "Demokalender · Nur bis zum Neuladen gespeichert."));
      function input(label, type, value) {
        const wrap = node("label", "", label);
        const field = node("input");
        field.type = type;
        field.value = value;
        wrap.append(field);
        body.append(wrap);
        return field;
      }
      function local(value) {
        return new Date(value - value.getTimezoneOffset() * 60000).toISOString().slice(0,16);
      }
      const title = input("Titel", "text", event?.original ? event.original.props.subject || "" : event?.title || "");
      const place = input("Ort", "text", event?.location || "");
      const initial = new Date(selected);
      initial.setMinutes(prefs.start_working_hour);
      const duration = prefs.default_appointment_period * 60000;
      const start = input("Von", "datetime-local", local(event?.start || initial));
      const end = input("Bis", "datetime-local", local(event?.end || new Date(+initial + duration)));
      const whole = input("Ganztägig", "checkbox", "");
      whole.checked = !!event?.allDay;
      function dateMode() {
        for (const field of [start,end]) {
          const day = field.value.slice(0,10);
          field.type = whole.checked ? "date" : "datetime-local";
          field.value = day + (whole.checked ? "" : field === start ? "T09:00" : "T10:00");
        }
        if (whole.checked && end.value <= start.value && start.value) {
          end.value = local(shift(new Date(start.value + "T00:00"),1)).slice(0,10);
        }
        end.parentElement.firstChild.data = whole.checked ? "Bis (exklusiv)" : "Bis";
      }
      whole.onchange = dateMode;
      if (whole.checked) dateMode();
      start.onchange = () => {
        if (whole.checked) return dateMode();
        if (!event && start.value) end.value = local(new Date(+new Date(start.value) + duration));
      };
      const reminder = input("Erinnerung (Min. vorher)", "number",
        event ? event.reminder ?? "" : prefs.default_reminder ? prefs.default_reminder_time : "");
      reminder.min = 0;
      reminder.max = 40320;
      reminder.placeholder = "Keine";
      const raw = event?.original?.props?.categories;
      const names = Array.isArray(raw) ? raw.join("; ") : typeof raw === "string" ? raw :
        event?.categories.map(c => c.name).join("; ") || "";
      const categoryField = input("Kategorien","text",names);
      categoryField.defaultValue = categoryField.value;
      categoryField.placeholder = "Mit Semikolon trennen";
      const preview = node("div","event-preview");
      const updatePreview = () => {
        preview.replaceChildren();
        const sample = {categories:categories({...event?.original?.props,categories:categoryField.value},colors)};
        badges(preview,sample);
      };
      categoryField.oninput = updatePreview;
      updatePreview();
      body.append(preview);
      const notes = node("textarea");
      notes.value = event?.body || "";
      notes.placeholder = "Notizen";
      notes.setAttribute("aria-label","Notizen");
      body.append(notes);
      if (!source.checkSession) body.append(node("p", "note", "Erinnerungen werden in der Demo nur im Termin angezeigt."));
      const save = node("button", "primary", "Speichern");
      const error = node("p", "note");
      error.hidden = true;
      save.onclick = () => {
        if (!reminder.checkValidity()) {
          reminder.reportValidity();
          return;
        }
        if (!title.value.trim() || !(new Date(start.value) < new Date(end.value))) {
          error.textContent = "Bitte Titel und einen gültigen Zeitraum eingeben.";
          error.hidden = false;
          return;
        }
        const instant = value => new Date(value + (whole.checked ? "T00:00" : ""));
        const from = instant(start.value), until = instant(end.value);
        const values = {subject:title.value.trim(),location:place.value.trim(),alldayevent:whole.checked,
          reminder:reminder.value === "" ? null : reminder.valueAsNumber, startdate:+from/1000,duedate:+until/1000};
        if (notes.value !== (event?.body || "")) values.body = notes.value;
        if (categoryField.value !== categoryField.defaultValue) values.categories = categoryField.value;
        commit(event,values,from);
      };
      body.append(error, save);
      if (!dialog.open) dialog.showModal();
      title.focus();
    }

    function badges(parent, event) {
      if (!event.categories.length) return;
      const list = node("span", "category-list");
      for (const {name, color} of event.categories) {
        const chip = node("span", "category");
        const dot = node("i");
        chip.style.setProperty("--event-color",color);
        chip.style.setProperty("--event-ink",ink(color));
        dot.style.backgroundColor = color;
        chip.append(dot, name);
        list.append(chip);
      }
      parent.append(list);
    }

    function details(event) {
      const body = $("event-body");
      $("event-label").textContent = "Termin";
      const last = event.allDay && event.end > event.start ? shift(event.end, -1) : event.end;
      const dates = date.format(event.start) + (date.format(last) === date.format(event.start) ? "" : " – " + date.format(last));
      const heading = node("div","event-heading");
      tone(heading,event);
      heading.append(node("h2", "", event.title), node("p", "", dates), node("p", "", text(event)));
      body.replaceChildren(heading);
      if (!active.primary) body.append(node("p","note",label(active)));
      if (event.location) body.append(node("p", "", event.location));
      badges(body, event);
      if (source.saveEvent && event.reminder != null) {
        body.append(node("p", "note", event.reminder ? "Erinnerung " + event.reminder + " Min. vorher" : "Erinnerung bei Beginn"));
      }
      if (event.recurring) body.append(node("p", "note", "Serientermin"));
      if (event.body) body.append(node("p","event-notes",event.body));
      dialog.showModal();
      if (event.recurring || event.meeting) {
        body.append(node("p","note","Serien und Besprechungen bitte in grommunio Web verwalten."));
        return;
      }
      if (!source.saveEvent || !event.id) return;
      const book = active;
      const stillOpen = () => dialog.open && book === active && heading.isConnected;
      async function freshEvent() {
        if (!source.appointment) return event;
        const original = await source.appointment(book,event.id);
        const value = normalize({entryid:event.id,props:original.props},colors);
        if (!value) throw Error("Ungültiger Termin");
        return {...value,original};
      }
      const showActions = value => {
        if (!stillOpen()) return;
        const editAllowed = allowed("edit",value), removeAllowed = allowed("delete",value);
        if (!editAllowed && !removeAllowed) {
          body.append(node("p","note","Dieser Termin ist schreibgeschützt."));
          return;
        }
        async function prepareAction(deleting) {
          if (busy) return;
          busy = true;
          let fresh;
          try {
            fresh = await freshEvent();
            if (!stillOpen()) return;
            if (!allowed(deleting ? "delete" : "edit",fresh)) throw Error();
          } catch {
            if (stillOpen()) body.append(node("p","danger","Termin kann nicht geändert werden. Bitte aktualisieren."));
            return;
          } finally { busy = false; }
          if (!deleting) edit(fresh);
          else if (confirm("Termin „" + fresh.title + "“ aus „" + label(book) + "“ entfernen?")) commit(fresh,null);
        }
        if (editAllowed) {
          const change = node("button","primary","Bearbeiten");
          change.onclick = () => prepareAction(false);
          body.append(change);
        }
        if (removeAllowed) {
          const remove = node("button","danger","Termin entfernen");
          remove.onclick = () => prepareAction(true);
          body.append(remove);
        }
      };
      if (!book.primary && event.access == null && source.appointment) {
        // Some list responses omit PR_ACCESS. Ask for the selected item only.
        freshEvent().then(showActions,() => {
          if (stillOpen()) body.append(node("p","note","Berechtigungen nicht verfügbar."));
        });
      } else showActions(event);
    }

    function tone(element, event) {
      const accent = event.categories.at(-1)?.color || "#1976d2";
      element.style.setProperty("--event-color",accent);
      element.classList.toggle("categorized",!!event.categories.length);
      element.style.setProperty("--event-ink",ink(accent));
    }

    function entry(event, day) {
      const row = node("button", "appointment");
      tone(row,event);
      const copy = node("span");
      copy.append(node("strong", "", event.title));
      if (event.location) copy.append(node("small", "", event.location));
      badges(copy, event);
      const when = event.allDay ? "Ganztägig" :
        (event.start < day ? "läuft" : clock.format(event.start)) +
        "\n" + (event.end > shift(day, 1) ? "weiter" : clock.format(event.end));
      row.append(node("time", "", when), copy);
      row.onclick = () => details(event);
      return row;
    }

    function dayList(day, heading) {
      const listed = events.filter(event=>occurs(event,day));
      if (!heading && !listed.length) return;
      heading ||= node("h3","day agenda-heading");
      heading.textContent = full.format(day);
      if (prefs.working_days.includes(day.getDay())) {
        const at = minute => {
          const time = new Date(day);
          time.setMinutes(minute);
          return clock.format(time);
        };
        heading.append(node("small", "", "Arbeitszeit " + at(prefs.start_working_hour) + " – " + at(prefs.end_working_hour)));
      }
      if (!heading.id) $("agenda").append(heading);
      if (status || !listed.length) $("agenda").append(node("p", "empty", status || "Keine Termine an diesem Tag."));
      for (const event of listed) $("agenda").append(entry(event,day));
    }

    function weekEntry(event,day) {
      const button = node("button","week-entry");
      tone(button,event);
      const when = event.allDay ? "Ganztägig" : (event.start < day ? "läuft" : clock.format(event.start));
      button.setAttribute("aria-label",[full.format(day),text(event),event.title,...event.categories.map(c=>c.name)].join(", "));
      if (!event.allDay) button.append(node("time","",when));
      button.append(node("strong","",event.title));
      button.onclick = () => details(event);
      return button;
    }

    function weekGrid(days) {
      const grid = $("calendar-grid"), panel = $("week-events");
      const allDay = events.filter(event=>event.allDay && days.some(day=>occurs(event,day)));
      if (allDay.length) {
        panel.append(node("span","week-key","Ganz-\ntägig"));
        for (const day of days) {
          const box = node("div","all-day");
          for (const event of allDay) if (occurs(event,day)) box.append(weekEntry(event,day));
          panel.append(box);
        }
      }
      const times = node("div","week-key hours");
      for (let hour=0;hour<24;hour++) times.append(node("time","",String(hour).padStart(2,"0")+":00"));
      panel.append(times);
      let earliest = prefs.start_working_hour;
      const widths = [];
      for (const day of days) {
        const column = node("div","week-column");
        column.classList.toggle("selected",+day === +selected);
        if (prefs.working_days.includes(day.getDay())) {
          const hours = node("div","work-hours");
          hours.style.top = prefs.start_working_hour/14.4 + "%";
          hours.style.height = (prefs.end_working_hour - prefs.start_working_hour)/14.4 + "%";
          column.append(hours);
        }
        let lanes = 1;
        for (const {event,top,bottom,column:lane,group} of timedSlots(events,day)) {
          lanes = Math.max(lanes,group.columns);
          earliest = Math.min(earliest,top);
          const card = weekEntry(event,day);
          card.classList.toggle("short",bottom-top < 42);
          card.style.top = top/14.4 + "%";
          card.style.height = "calc(" + (bottom-top)/14.4 + "% - 2px)";
          card.style.left = lane * 100/group.columns + "%";
          card.style.width = "calc(" + 100/group.columns + "% - 2px)";
          column.append(card);
        }
        widths.push("minmax(" + (lanes === 1 ? 99 : lanes*82) + "px,1fr)");
        panel.append(column);
      }
      grid.style.setProperty("--week-columns","46px " + widths.join(" "));
      const selectedButton = $("dates").querySelector('[aria-pressed="true"]');
      const offset = selectedButton.getBoundingClientRect().left - grid.getBoundingClientRect().left + grid.scrollLeft;
      grid.scrollLeft = offset - (grid.clientWidth - selectedButton.offsetWidth + 46)/2;
      grid.scrollTop = Math.max(0,earliest-45) * times.offsetHeight/1440;
    }

    function period() {
      if (view === "month") {
        const first = new Date(selected.getFullYear(),selected.getMonth(),1);
        return [first,new Date(first.getFullYear(),first.getMonth()+1,1)];
      }
      const from = view === "week" ? weekStart(selected,prefs.week_start) : selected;
      return [from,shift(from,7)];
    }

    function render() {
      const weekly = view === "week", expanded = view === "month";
      $("calendar").dataset.view = view;
      $("calendar-view").value = view;
      $("new-event").hidden = !allowed("create") || !!status;
      const title = $("calendar").querySelector("h1");
      title.textContent = active && !active.primary && source.checkSession &&
        /^(kalender|calendar)$/i.test(active.name) ? active.label : active?.name || "Kalender";
      title.title = active ? label(active) : "";
      const [start,end] = period();
      $("month").textContent = expanded ? month.format(selected) :
        (shortDate.formatRange?.(start,shift(end,-1)) || shortDate.format(start));
      $("prev-month").setAttribute("aria-label", expanded ? "Voriger Monat" : "Vorige Woche");
      $("next-month").setAttribute("aria-label", expanded ? "Nächster Monat" : "Nächste Woche");
      $("month").setAttribute("aria-expanded", String(expanded));
      const week = weekStart(selected,prefs.week_start);
      const [first,until] = expanded ? monthRange(selected,prefs.week_start) : [week,shift(week,7)];
      const today = shift(new Date(), 0), days = [];
      $("dates").replaceChildren();
      $("weekdays").hidden = weekly;
      if (weekly) $("dates").append(node("span","week-key",""));
      for (let d = first; d < until; d = shift(d, 1)) {
        days.push(d);
        const day = node("button", "", String(d.getDate()));
        const listed = events.filter(event => occurs(event, d));
        const count = listed.length;
        const inRange = d >= start && d < end;
        day.setAttribute("aria-label", full.format(d) + (status || !inRange ? "" : ", " + count + (count === 1 ? " Termin" : " Termine")));
        day.setAttribute("aria-pressed", String(+d === +selected));
        if (+d === +today) day.setAttribute("aria-current", "date");
        day.classList.toggle("outside", expanded && !inRange);
        if (weekly) day.prepend(node("small","",VigSettings.weekdays[d.getDay()].slice(0,2)));
        if (!weekly && prefs.datepicker_show_busy && inRange && count) {
          const dots = node("span","busy-colors");
          for (const color of new Set(listed.map(e=>e.categories.at(-1)?.color || "#1976d2"))) {
            const dot = node("i");
            dot.style.backgroundColor = color;
            dots.append(dot);
            if (dots.childElementCount === 3) break;
          }
          day.append(dots);
        }
        day.onclick = () => choose(d);
        $("dates").append(day);
      }
      $("day-heading").hidden = weekly;
      $("agenda").replaceChildren();
      $("agenda").hidden = weekly && !status;
      $("week-events").replaceChildren();
      $("week-events").hidden = !weekly || !!status;
      if (weekly) {
        if (status) $("agenda").append(node("p","empty",status));
        else weekGrid(days);
      } else {
        dayList(selected,$("day-heading"));
        if (view === "agenda" && !status) {
          for (let i=1;i<7;i++) dayList(shift(selected,i));
        }
      }
    }

    async function load(force = false) {
      const version = ++request;
      events = [];
      range = null;
      status = active ? "Termine werden geladen …" : available.length ?
        "Alle Kalender sind ausgeblendet. Öffne die Kalenderauswahl zum Einblenden." : "Kein Kalender verfügbar.";
      render();
      if (!active) return;
      const [start,end] = period();
      try {
        const cached = source.cache?.calendar(active,start,end,force);
        if (cached?.data) {
          await source.checkSession();
          if (request !== version) return;
          events = cached.data.map(event=>({...event,start:new Date(event.start),end:new Date(event.end)}));
          // The cache holds precisely the last loaded calendar and interval.
          // Keep the full palette for the editor, including unused categories.
        } else {
          colors.clear();
          const [records, items] = await Promise.all([
            source.appointments(active, start, end),
            source.categories ? source.categories(active).catch(() => null) : null
          ]);
          if (request !== version) return;
          colors = palette(items);
          events = records.map(record => normalize(record, colors)).filter(Boolean)
            .filter(event => event.start < end && (event.end > start || +event.start === +start))
            .sort((a,b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
          cached?.save(events);
        }
        range = [+start,+end];
        status = "";
      } catch {
        if (request !== version) return;
        status = "Kalender nicht erreichbar. Bitte aktualisieren.";
      }
      render();
    }

    function choose(day) {
      selected = day;
      $("agenda-scroll").scrollTop = 0;
      $("agenda").scrollTop = 0;
      const [start,end] = period();
      if (+start !== range?.[0] || +end !== range?.[1]) load();
      else render();
    }
    function step(n) {
      if (view !== "month") return choose(shift(selected, n * 7));
      const last = new Date(selected.getFullYear(), selected.getMonth() + n + 1, 0);
      choose(new Date(last.getFullYear(), last.getMonth(), Math.min(selected.getDate(), last.getDate())));
    }
    let touch;
    $("dates").onpointerdown = event => {
      if (view !== "week" && event.isPrimary && event.clientX > 18 && event.clientX < innerWidth - 18) {
        touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }
    };
    $("dates").onpointercancel = () => { touch = null; };
    $("dates").onpointerup = event => {
      if (event.pointerId !== touch?.id) return;
      const dx = event.clientX - touch.x;
      const dy = event.clientY - touch.y;
      touch = null;
      if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    };
    function changeView(next) {
      view = next;
      $("calendar-grid").scrollTo(0,0);
      choose(selected);
    }
    $("calendar-view").onchange = e => changeView(e.target.value);
    $("month").onclick = () => changeView(view === "month" ? "week" : "month");
    $("prev-month").onclick = () => step(-1);
    $("next-month").onclick = () => step(1);
    $("today").onclick = () => choose(shift(new Date(), 0));
    $("reload-dates").onclick = () => load(true);
    if (source.saveEvent) {
      $("new-event").onclick = () => { if (allowed("create") && !status) edit(); };
    }
    return { prepare, setFolders, load, configure, clear() {
      setFolders([]);
      order = [];
      hidden.clear();
      colors.clear();
      prefs = null;
      $("day-heading").replaceChildren();
      $("weekdays").replaceChildren();
      for (const id of ["agenda","dates","week-events","event-body","calendars"]) $(id).replaceChildren();
      $("calendar").querySelector("h1").textContent = "Kalender";
      $("calendar").querySelector("h1").removeAttribute("title");
    } };
  }
  return { mount, folders, permits, normalize, occurs, monthRange, palette, weekStart, timedSlots };
})();
if (typeof module !== "undefined") module.exports = VigCalendar;
