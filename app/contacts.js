"use strict";

const VigContacts = (() => {
  const clean = value => typeof value === "string" ? value.trim() : "";
  const fold = value => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss");
  const collator = new Intl.Collator("de", {sensitivity:"base"});
  const pageSize = 100;

  function folders(stores) {
    const books = [];
    for (const {props = {}, store_entryid:storeId, folders} of stores) {
      if (!storeId) continue;
      const primary = props.mdb_provider === "5494a1c0297f101ba58708002b2a2517";
      const preferred = props.default_folder_contact;
      const owner = clean(props.mailbox_owner_name) || clean(props.display_name) || "Postfach";
      const names = new Map();
      if (preferred) names.set(preferred, "Kontakte");
      function visit(items) {
        for (const row of items || []) {
          const p = row.props || {};
          const id = row.entryid || p.entryid || p.folder_entryid;
          if (id && (id === preferred || /^IPF\.Contact(?:\.|$)/i.test(p.container_class))) {
            names.set(id, clean(p.display_name) || "Kontakte");
          }
          visit(row.folders?.item);
        }
      }
      visit(folders?.item);
      for (const [id, name] of names) {
        books.push({id, storeId, label:owner + " · " + name, primary, preferred:id === preferred});
      }
    }
    return books.sort((a,b) => Number(b.primary) - Number(a.primary));
  }

  function normalize(record, valid = VigMail.singleAddress) {
    const p = record.props || {};
    const addresses = new Map();
    for (const value of [p.email_address_1, p.email_address_2, p.email_address_3, p.smtp_address || p.email_address]) {
      if (!valid(value)) continue;
      const email = clean(value);
      if (!addresses.has(email.toLowerCase())) addresses.set(email.toLowerCase(), email);
    }
    const emails = [...addresses.values()];
    const numbers = [
      ["Mobil", p.cellular_telephone_number || p.mobile_telephone_number],
      ["Geschäftlich", p.business_telephone_number || p.office_telephone_number],
      ["Privat", p.home_telephone_number], ["Telefon", p.primary_telephone_number]
    ].map(([label, number]) => [label, clean(number)]).filter(([, number]) => number);
    const company = [p.title, p.department_name, p.company_name].map(clean).filter(Boolean).join(" · ");
    const fullName = [clean(p.given_name), clean(p.surname)].filter(Boolean).join(" ");
    const name = clean(p.display_name) || fullName || clean(p.fileas) || clean(p.company_name) || emails[0] || "Ohne Namen";
    const terms = fold([name, fullName, clean(p.fileas), company, ...emails, ...numbers.map(n => n[1])].join(" "));
    return {id:record.entryid || p.entryid, type:p.message_class, name, emails, numbers, company, terms};
  }

  function segment(value, cursor) {
    const start = value.slice(0, cursor).search(/[^,;]*$/);
    const next = value.slice(cursor).search(/[,;]/);
    const end = next < 0 ? value.length : cursor + next;
    return {start, end, query:value.slice(start,end).trim()};
  }

  function mount(source, node, icon, avatar, prefs, compose) {
    const $ = id => document.getElementById(id);
    const picker = $("contact-picker"), add = $("add-recipients");
    const fields = ["to","cc","bcc"].map($);
    const selected = new Map();
    let books = [], target, partial, closed = false;

    // Pages are shared only within this mount and discarded on session change.
    // Fetch another page on demand. A repeated page must not start a loop.
    async function read(book) {
      if (book.pending) return book.pending;
      if (book.done || closed) return;
      const offset = book.offset || 0;
      book.pending = (async () => {
        const {items, total} = await source.contacts(book, offset, pageSize, book.query);
        if (closed || !books.includes(book.parent || book)) return;
        const first = items[0]?.entryid || items[0]?.props?.entryid;
        if (offset && first && book.first === first) throw Error("Kontaktseite wiederholt");
        book.first = first;
        book.rows.push(...items.filter(row => book.primary || !row.props?.private).map(row => normalize(row)));
        book.offset = offset + items.length;
        book.done = !items.length || (Number.isFinite(total) ? book.offset >= total : items.length < pageSize);
      })().finally(() => { book.pending = null; });
      return book.pending;
    }

    function person(row, subtitle) {
      const button = node("button", "person");
      const copy = node("span", "person-copy");
      copy.append(node("strong", "", row.name));
      if (subtitle) copy.append(node("span", "", subtitle));
      button.append(avatar(node("span", "avatar"), row.name), copy);
      return button;
    }

    function detail(row) {
      const card = $("contact-card");
      card.replaceChildren(avatar(node("span", "avatar"), row.name), node("h3", "", row.name));
      if (row.company) card.append(node("p", "", row.company));
      for (const address of row.emails) {
        const button = node("button", "contact-action");
        button.append(icon("envelope"), node("span", "", address));
        button.onclick = () => { $("contact-detail").close(); compose(address); };
        card.append(button);
      }
      for (const [label, number] of row.numbers) {
        const phone = node("a", "contact-action");
        phone.append(icon("phone"), node("span", "", label + " · " + number));
        if (/^\+?[\d ()/.-]+$/.test(number)) phone.href = "tel:" + number.replace(/[^\d+]/g, "");
        card.append(phone);
      }
      if (!row.emails.length && !row.numbers.length) card.append(node("p","","Keine Kontaktdaten hinterlegt."));
      if (editable() && row.id && (!row.type || row.type === "IPM.Contact")) {
        const edit = node("button","primary","Bearbeiten");
        edit.onclick = () => { $("contact-detail").close(); editContact(row); };
        card.append(edit);
      }
      $("contact-detail").showModal();
    }

    const existing = () => new Set(fields.flatMap(field => field.value.split(/[,;]/)).map(v => v.trim().toLowerCase()));
    function updateCount() {
      add.disabled = !selected.size;
      add.textContent = selected.size ? "Übernehmen (" + selected.size + ")" : "Übernehmen";
    }
    function option(row, email, taken) {
      const button = person(row, email);
      const key = email.toLowerCase();
      button.disabled = taken.has(key);
      button.append(icon("check"));
      const mark = () => button.setAttribute("aria-pressed", String(button.disabled || selected.has(key)));
      mark();
      button.onclick = () => {
        if (selected.has(key)) selected.delete(key);
        else selected.set(key, email);
        mark();
        updateCount();
      };
      return button;
    }

    function view(prefix) {
      const choosing = prefix === "picker";
      const list = $(prefix + "-list"), select = node("select");
      select.id = prefix + "-book";
      select.setAttribute("aria-label","Adressbuch");
      const input = node("input");
      input.type = "search";
      input.id = prefix + "-search";
      input.placeholder = "Name, Firma oder E-Mail";
      input.setAttribute("aria-label", "Kontakte durchsuchen");
      input.autocomplete = "off";
      input.maxLength = 128;
      const label = node("label");
      label.append(icon("search"),input);
      $(prefix + "-tools").append(select, label);
      let version = 0, timer, results, limit = pageSize;
      const active = () => !closed && (choosing ? picker.open : !$("contacts").hidden);
      function note(text) {
        const p = node("p","contact-note",text);
        p.setAttribute("role","status");
        list.append(p);
      }
      function paint(rows, book, query) {
        const taken = existing(), seen = new Set();
        const matches = [], term = fold(query);
        for (const row of rows) {
          if (term && !row.terms.includes(term)) continue;
          if (!choosing) matches.push({row});
          else for (const email of row.emails) {
            const key = email.toLowerCase();
            if (!seen.has(key)) matches.push({row,email});
            seen.add(key);
          }
        }
        matches.sort((a,b) => collator.compare(a.row.name,b.row.name));
        const fragment = document.createDocumentFragment();
        let group;
        for (const {row,email} of matches.slice(0,limit)) {
          const initial = fold(row.name)[0]?.toUpperCase();
          const letter = /^[A-Z]$/.test(initial) ? initial : "#";
          if (letter !== group && !choosing) fragment.append(node("h2","contact-letter",letter));
          group = letter;
          if (choosing) fragment.append(option(row,email,taken));
          else {
            const button = person(row, row.company || row.emails[0] || row.numbers[0]?.[1]);
            button.onclick = () => detail(row);
            fragment.append(button);
          }
        }
        list.replaceChildren(fragment);
        if (!matches.length) note(choosing ? "Keine passenden E-Mail-Adressen." : "Keine Kontakte gefunden.");
        if (matches.length > limit || (!book.directory && !book.done)) {
          const more = node("button","link","Weitere Kontakte laden");
          more.onclick = () => { limit += pageSize; refresh(); };
          list.append(more);
        }
      }
      async function refresh() {
        const id = ++version;
        clearTimeout(timer);
        if (!active()) return;
        const book = books[select.selectedIndex], query = input.value.trim();
        if (!choosing) $("new-contact").hidden = !editable();
        const current = () => version === id && active() && books[select.selectedIndex] === book;
        list.replaceChildren();
        if (!book) return note("Kein Kontaktordner verfügbar.");
        if (book.directory && query.length < 3) return note("Gib mindestens drei Zeichen für die Suche im Firmenverzeichnis ein.");
        note("Kontakte werden geladen …");
        try {
          if (book.directory) {
            const items = await source.directory(query);
            if (!current()) return;
            list.replaceChildren();
            if (!items) return note("Zu viele Treffer. Bitte grenze die Suche weiter ein.");
            paint(items.map(row => normalize(row)), book, "");
          } else {
            // Only search the server when we do not already have the full book.
            let page = book;
            if (query && !book.done && source.checkSession) {
              if (results?.query !== query || results.parent !== book) {
                results = {...book.folder, parent:book, query, rows:[]};
              }
              page = results;
            }
            while (current() && !page.done && (page.offset || 0) < limit) {
              await read(page);
            }
            if (current()) paint(page.rows,page,query);
          }
        } catch {
          if (!current()) return;
          list.replaceChildren();
          note("Kontakte konnten nicht geladen werden.");
          const retry = node("button","link","Erneut versuchen");
          retry.onclick = refresh;
          list.append(retry);
        }
      }
      function reset(query = "") {
        limit = pageSize;
        list.scrollTop = 0;
        input.value = query;
        refresh();
      }
      select.onchange = () => reset();
      input.oninput = () => {
        version++;
        clearTimeout(timer);
        list.scrollTop = 0;
        list.replaceChildren();
        limit = pageSize;
        timer = setTimeout(refresh, books[select.selectedIndex]?.directory ? 300 : 80);
      };
      return {
        refresh, reset, invalidate() { results = null; },
        setBooks() {
          const index = select.selectedIndex;
          select.replaceChildren(...books.map(book => node("option","",book.label)));
          select.hidden = books.length < 2;
          select.selectedIndex = index >= 0 && books[index] ? index : 0;
        },
        clear() {
          version++;
          results = null;
          clearTimeout(timer);
          list.replaceChildren();
          input.value = "";
        },
        book: () => books[select.selectedIndex]
      };
    }
    const tab = view("contact"), choice = view("picker");
    const editDialog = $("contact-edit"), fieldsBox = $("contact-fields");
    const editable = () => source.saveContact && tab.book()?.primary;
    let editVersion = 0, saving = false;
    async function editContact(row) {
      if (!editable() || saving || closed) return;
      const book = tab.book(), version = ++editVersion;
      $("edit-title").textContent = row ? "Kontakt bearbeiten" : "Neuer Kontakt";
      fieldsBox.textContent = "Kontakt wird geladen …";
      editDialog.showModal();
      let item;
      if (row) {
        try { item = await source.contact(book,row.id); }
        catch {
          if (!closed && version === editVersion) fieldsBox.textContent = "Kontakt konnte nicht geöffnet werden.";
          return;
        }
      }
      if (closed || version !== editVersion || !editDialog.open) return;
      fieldsBox.replaceChildren();
      const inputs = {};
      for (const [key,label] of Object.entries({
        display_name:"Anzeigename",given_name:"Vorname",surname:"Nachname",company_name:"Firma",
        title:"Position",department_name:"Abteilung",email_address_1:"E-Mail",email_address_2:"E-Mail 2",
        email_address_3:"E-Mail 3",cellular_telephone_number:"Mobil",business_telephone_number:"Telefon geschäftlich",
        home_telephone_number:"Telefon privat"
      })) {
        const wrap = node("label","",label);
        const input = inputs[key] = node("input");
        input.autocomplete = "off";
        input.id = "contact-" + key;
        input.value = item?.props[key] || "";
        input.maxLength = 255;
        if (key.startsWith("email_")) {
          input.inputMode = "email";
          input.autocapitalize = "none";
          if (input.value && !VigMail.singleAddress(input.value)) input.readOnly = true;
        }
        if (key.endsWith("telephone_number")) input.type = "tel";
        wrap.append(input);
        fieldsBox.append(wrap);
      }
      const error = node("p","danger");
      error.setAttribute("role","alert");
      const save = node("button","primary","Speichern");
      async function submit(values) {
        if (saving || book !== tab.book() || closed) return;
        saving = fieldsBox.inert = true;
        try {
          await source.saveContact(book,item,values);
          if (closed) return;
          editDialog.close();
          tab.invalidate();
          choice.invalidate();
          Object.assign(book,{rows:[],offset:0,done:false,first:null});
          tab.reset();
        } catch {
          if (!closed) error.textContent = "Änderung nicht bestätigt. Bitte Kontakte aktualisieren und neu öffnen.";
        } finally { saving = fieldsBox.inert = false; }
      }
      save.onclick = () => {
        const values = {};
        for (const [key,input] of Object.entries(inputs)) {
          values[key] = input.value.trim();
          if (input.inputMode === "email" && !input.readOnly && values[key] && !VigMail.singleAddress(values[key])) {
            error.textContent = "Bitte eine gültige E-Mail-Adresse eingeben.";
            input.focus();
            return;
          }
        }
        values.display_name ||= [values.given_name,values.surname].filter(Boolean).join(" ") || values.company_name || values.email_address_1;
        if (!values.display_name) { error.textContent = "Bitte einen Namen, eine Firma oder E-Mail eingeben."; return; }
        submit(values);
      };
      fieldsBox.append(error,save);
      if (item) {
        const remove = node("button","danger","Kontakt entfernen");
        remove.onclick = () => {
          if (confirm("„" + row.name + "“ in den Papierkorb verschieben? Verknüpfte Kalendertermine bleiben erhalten.")) submit(null);
        };
        fieldsBox.append(remove);
      }
      fieldsBox.scrollTop = editDialog.scrollTop = 0;
    }
    $("new-contact").onclick = () => editContact();
    $("reload-contacts").onclick = () => {
      const book = tab.book();
      tab.invalidate();
      if (book && !book.directory && !book.pending) Object.assign(book,{rows:[],offset:0,done:false});
      tab.refresh();
    };

    // Only replace the address under the caret and preserve the other recipients.
    const options = node("div","address-options");
    options.id = "address-options";
    options.setAttribute("role","listbox");
    options.setAttribute("aria-label","Adressvorschläge");
    let ticket = 0, timer, focusIndex = -1;
    function dismiss() {
      ticket++;
      clearTimeout(timer);
      focusIndex = -1;
      options.remove();
      options.replaceChildren();
      for (const field of fields) {
        field.setAttribute("aria-expanded","false");
        field.removeAttribute("aria-activedescendant");
      }
    }
    function insert(field, addresses, part) {
      dismiss();
      const value = field.value;
      let before = value, after = "";
      if (part) {
        before = value.slice(0,part.start);
        after = value.slice(part.end);
      }
      before = before.trimEnd();
      if (before) before += /[,;]$/.test(before) ? " " : "; ";
      const text = before + addresses.join("; ") + (after ? "" : "; ");
      field.value = text + after;
      field.focus();
      field.setSelectionRange(text.length,text.length);
      field.dispatchEvent(new Event("input",{bubbles:true}));
    }
    function suggest(field) {
      dismiss();
      const part = segment(field.value,field.selectionStart);
      if (!part.query || part.query.length > 254 || document.activeElement !== field) return;
      const id = ticket, term = fold(part.query);
      const current = () => id === ticket && !closed && document.activeElement === field && !$("editor").hidden;
      const taken = existing(), candidates = new Map();
      function append(row, email) {
        const key = email.toLowerCase();
        if (!taken.has(key) && !candidates.has(key) && candidates.size < 8) candidates.set(key, {row,email});
      }
      function paint() {
        if (!current() || !candidates.size || focusIndex >= 0) return;
        options.replaceChildren();
        for (const {row,email} of candidates.values()) {
          const button = person(row,email);
          button.id = "address-option-" + options.childElementCount;
          button.setAttribute("role","option");
          button.tabIndex = -1;
          button.onmousedown = event => event.preventDefault();
          button.onclick = () => insert(field,[email],part);
          options.append(button);
        }
        field.closest(".recipient-line").after(options);
        field.setAttribute("aria-expanded","true");
      }
      const book = books.find(b => b.primary && b.preferred) || books.find(b => b.primary);
      function local(rows) {
        if (!book || !current()) return;
        for (const row of rows) {
          if (!row.terms.includes(term)) continue;
          const name = fold(row.name + " " + row.company);
          const matches = name.startsWith(term) || name.includes(" " + term);
          for (const email of row.emails) {
            if (matches || fold(email).startsWith(term)) append(row,email);
          }
          if (candidates.size >= 8) break;
        }
        paint();
      }
      if (book) local(book.rows);
      timer = setTimeout(() => {
        if (!current()) return;
        const {suggest_from_history:history, suggest_from_directory:directory} = prefs();
        if (source.suggestions && (history || (directory && term.length >= 3))) {
          source.suggestions(part.query, !!directory).then(rows => {
            if (!current()) return;
            for (const p of rows) {
              if (p.source === "directory" ? !directory : !history) continue;
              const row = normalize({props:{display_name:p.display_name,smtp_address:p.smtp_address || p.email_address}});
              for (const email of row.emails) append(row,email);
            }
            paint();
          }).catch(() => {}); // Cached contact matches still work.
        }
        if (book && !book.done && candidates.size < 8) {
          source.contacts(book,0,24,part.query,true).then(({items}) => {
            if (current()) local(items.map(row => normalize(row)));
          }).catch(() => {}); // The contact picker provides explicit retry.
        }
      }, 200);
    }
    for (const field of fields) {
      field.setAttribute("role","combobox");
      field.setAttribute("aria-autocomplete","list");
      field.setAttribute("aria-controls",options.id);
      field.setAttribute("aria-expanded","false");
      field.oninput = event => { if (!event.isComposing) suggest(field); };
      field.onblur = dismiss;
      field.onclick = () => suggest(field);
      field.onkeydown = event => {
        if (!options.isConnected || event.isComposing) return;
        if (event.key === "Escape" || ["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return dismiss();
        const buttons = [...options.children];
        if (event.key === "Enter" && focusIndex >= 0) {
          event.preventDefault();
          buttons[focusIndex].click();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const delta = event.key === "ArrowDown" ? 1 : -1;
          focusIndex = focusIndex < 0 && delta < 0 ? buttons.length - 1 :
            (focusIndex + delta + buttons.length) % buttons.length;
          buttons.forEach((b,i) => b.setAttribute("aria-selected",String(i === focusIndex)));
          field.setAttribute("aria-activedescendant",buttons[focusIndex].id);
          buttons[focusIndex].scrollIntoView({block:"nearest"});
        }
      };
    }
    for (const button of document.querySelectorAll("[data-book]")) {
      button.hidden = false;
      button.onclick = () => {
        dismiss();
        target = $(button.dataset.book);
        const part = segment(target.value,target.selectionStart);
        partial = part.query && !VigMail.singleAddress(part.query) ? part : null;
        $("picker-title").textContent = "Kontakte für " + ({to:"An",cc:"Cc",bcc:"Bcc"})[target.id];
        selected.clear();
        updateCount();
        picker.showModal();
        choice.reset(partial?.query);
      };
    }
    picker.onclose = () => { selected.clear(); choice.clear(); };
    add.onclick = () => {
      const addresses = [...selected.values()];
      picker.close();
      if (addresses.length && target && !$("editor").hidden) insert(target,addresses,partial);
    };
    $("tab-contacts").hidden = false;
    return {
      setFolders(stores) {
        const next = folders(stores);
        if (source.directory) next.push({directory:true,label:"Firmenverzeichnis"});
        if (JSON.stringify(next) === JSON.stringify(books.map(b => b.folder))) return;
        books = next.map(folder => ({...folder,folder,rows:[]}));
        tab.setBooks();
        choice.setBooks();
      },
      open:tab.refresh, dismiss,
      clear() {
        closed = true;
        partial = target = null;
        editVersion++;
        fieldsBox.replaceChildren();
        dismiss();
        books = [];
        selected.clear();
        tab.clear();
        choice.clear();
        tab.setBooks();
        choice.setBooks();
        $("contact-card").replaceChildren();
      }
    };
  }
  return {mount,folders,normalize,segment};
})();
if (typeof module !== "undefined") module.exports = VigContacts;
