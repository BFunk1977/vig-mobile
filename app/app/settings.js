"use strict";

// Only the paths declared below may enter the view model. Never persist the
// server response. Writes are limited to explicitly edited, validated fields.
// Display choices only. Never accept arbitrary CSS from the server or storage.
const VigTheme = (() => {
  const colors = [
    ["Petrol","#00796b"], ["Ozean","#17689a"], ["Iris","#6746a3"],
    ["Beere","#a13064"], ["Terrakotta","#ae481c"], ["Graphit","#394857"]
  ];
  const initial = colors[0][1];
  const valid = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  function shade(hex, ratio) {
    // All buttons carry white text. Darken only the rendered paint until
    // white is legible, keeping the original colour for the swatch and sync.
    const rgb = hex.slice(1).match(/../g).map(c=>parseInt(c,16));
    const weights = [0.2126,0.7152,0.0722];
    for (let strength=100; strength>=0; strength--) {
      const channels = rgb.map(n=>Math.round(n*strength/100));
      const luminance = channels.reduce((sum,n,i)=>{
        const c = n/255;
        return sum + weights[i]*(c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
      },0);
      if (1.05/(luminance+0.05)>=ratio) return "#"+channels.map(n=>n.toString(16).padStart(2,"0")).join("");
    }
  }
  function apply(value) {
    const color = valid(value) ? value.toLowerCase() : initial;
    const ink = shade(color,4.7);
    const style = document.documentElement.style;
    style.setProperty("--primary",ink);
    style.setProperty("--active",shade(color,6));
    style.setProperty("--accent",color===initial ? "#14b8a6" : shade(color,2));
    style.setProperty("--deep",color===initial ? "#134e4a" : shade(color,9));
    document.querySelector('meta[name="theme-color"]').content=ink;
    return color!==ink;
  }
  function control(row, value, set, node) {
    row.classList.add("theme-choice");
    row.setAttribute("role","group");
    row.setAttribute("aria-label","Akzentfarbe");
    const title=node("div","theme-heading","Akzentfarbe");
    const reset=node("button","","Standard");
    const palette=node("div","theme-swatches");
    const custom=node("div","theme-custom");
    const picker=node("input");
    const text=node("input");
    const label=node("label","","Eigene Farbe");
    const hint=node("small");
    picker.type="color";
    picker.setAttribute("aria-label","Farbe auswählen");
    text.id=label.htmlFor="pref-accent_color";
    text.setAttribute("aria-label","Farbcode");
    text.placeholder="#00796B";
    text.autocomplete="off";
    text.spellcheck=false;
    text.maxLength=7;
    const options=colors.map(([name,color])=>{
      const button=node("button");
      button.title=name;
      button.setAttribute("aria-label",name);
      button.style.setProperty("--swatch",color);
      button.onclick=()=>select(color);
      palette.append(button);
      return button;
    });
    function select(raw,fromText=false) {
      const hex=raw.toLowerCase().replace(/^#?/,"#");
      if (!fromText) text.value=hex.toUpperCase();
      const ok=valid(hex);
      text.setAttribute("aria-invalid",String(!ok));
      options.forEach((button,i)=>button.setAttribute("aria-pressed",String(colors[i][1]===hex)));
      reset.disabled=hex===initial;
      if (ok) {
        picker.value=hex;
        hint.textContent=apply(hex) ? "Für gut lesbare Schrift werden helle Farben dunkler dargestellt." :
          "Nur die Mobilansicht ändert sich. Die Kalenderfarben bleiben erhalten.";
      }
      set(hex);
    }
    reset.onclick=()=>select(initial);
    picker.oninput=()=>select(picker.value);
    text.oninput=()=>select(text.value.trim(),true);
    title.append(reset);
    custom.append(picker,label,text);
    row.append(title,palette,custom,hint);
    select(value);
  }
  return {initial,valid,apply,control};
})();

const VigSettings = (() => {
  const weekdays = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const days = [1,2,3,4,5,6,0].map(day => [day, weekdays[day]]);
  const main = "main/", mail = "contexts/mail/", cal = "contexts/calendar/";
  const minutes = values => values.map(n => [n, n ? n + " Min." : "Bei Beginn"]);
  const fields = [];
  const groups = [];
  // The desktop stores a family stack and a size key, not the point size.
  const fontSizes = {"1":8,"1.1":9,"2":10,"2.1":11,"3":12,"4":14,"5":18,"6":24,"7":36};
  const families = [
    ["andale mono,monospace","Andale Mono"],["arial,helvetica,sans-serif","Arial"],
    ["arial black,sans-serif","Arial Black"],["book antiqua,palatino,serif","Book Antiqua"],
    ["comic sans ms,sans-serif","Comic Sans MS"],["courier new,courier,monospace","Courier New"],
    ["fira mono,monospace","Fira Mono"],["georgia,palatino,serif","Georgia"],
    ["helvetica,arial,sans-serif","Helvetica"],["impact,sans-serif","Impact"],["outfit,sans-serif","Outfit"],
    ["symbol","Symbol"],["tahoma,arial,helvetica,sans-serif","Tahoma"],["terminal,monaco,monospace","Terminal"],
    ["times new roman,times,serif","Times New Roman"],["trebuchet ms,geneva,sans-serif","Trebuchet MS"],
    ["verdana,geneva,sans-serif","Verdana"],["webdings","Webdings"],["wingdings,zapf dingbats","Wingdings"]
  ];
  function group(title, symbol, hint, scope = "mobile") {
    const section = { title, symbol, hint, scope, fields: [] };
    groups.push(section);
    return (path, label, initial, choices, key = path.split("/").at(-1)) => {
      const field = { path, label, initial, choices, key, scope };
      section.fields.push(field);
      fields.push(field);
    };
  }
  let add = group("Darstellung", "filter", "Akzentfarbe, Abstände, Datum und Uhrzeit");
  add("mobile/color_scheme", "Dunkelmodus", "light", [["light","Hell"],["dark","Dunkel"],["system","Wie auf dem Gerät"]]);
  add("mobile/accent_color", "Akzentfarbe", VigTheme.initial, "color");
  add(main + "default_context", "Beim Start öffnen", "mail", [["mail","E-Mail"],["contact","Kontakte"],["calendar","Kalender"]]);
  add(main + "density", "Zeilenabstand", "comfortable", [["comfortable","Komfortabel"], ["compact","Kompakt"]]);
  add(main + "datetime_display_format", "Datumsformat", "short", [["short","Kurz"], ["long","Lang"]]);
  add(main + "datetime_time_format", "Uhrzeit", "G:i", [["G:i","24 Stunden"], ["g:i A","12 Stunden"]]);
  add(main + "title_counter/show", "Ungelesene im Seitentitel zählen", true, null, "title_counter");
  add = group("Posteingang", "inbox", "Vorschau, Favoriten und Nachladen");
  add(main + "unread_borders", "Ungelesene farblich hervorheben", true);
  add("mobile/snippets", "Nachrichtenvorschau anzeigen", true);
  add(mail + "always_show_search_results_details", "Details bei Suchtreffern anzeigen", false);
  add("contexts/hierarchy/hide_favorites", "Favoriten ausblenden", false);
  add(mail + "enable_live_scroll", "Beim Scrollen weiterladen", false);
  add(main + "page_size", "E-Mails pro Seite", 30, [30,50,100,150,200,1000].map(n => [n,String(n)]));
  add = group("Wischgesten", "swipe-icon", "Links und rechts je Postfach festlegen");
  add("mobile/swipes", "Wischen, verschieben, Ordner, Papierkorb, markieren, gelesen, Archiv", {}, "swipes");
  add = group("Kalender", "cal", "Wochenbeginn, Ansicht und Termine");
  add(main + "week_start", "Erster Wochentag", 1, days);
  add("mobile/month", "Kalender beim Start", true, [[true,"Monat"],[false,"Woche"],["agenda","Agenda"]]);
  add(cal + "datepicker_show_busy", "Tage mit Terminen markieren", true);
  add = group("Arbeitszeit", "clock", "Arbeitstage und Arbeitsstunden");
  add(main + "working_days", "Arbeitstage", [1,2,3,4,5], "days");
  add(main + "start_working_hour", "Arbeitsbeginn", 540, "time");
  add(main + "end_working_hour", "Arbeitsende", 1020, "time");
  add = group("Benachrichtigungen", "bell", "Hinweise bei neuen E-Mails");
  add("mobile/notify", "Neue E-Mails beim Abgleich melden", true);
  add(main + "desktop_notification/autohide_time", "Anzeigedauer in Sekunden", 5, [1,60]);
  add = group("Verfassen", "drafts", "Antworten und Entwürfe", "demo");
  add(mail + "use_english_abbreviations", "Re und Fw statt AW und WG", false);
  add(mail + "autosave_enable", "Entwürfe automatisch speichern", true);
  add(mail + "autosave_time", "Intervall in Sekunden", 60, [60,3600]);
  add(main + "undo_redo/enable", "Mailaktionen rückgängig machen", true, null, "undo");
  add = group("Neue Termine", "cal", "Dauer, Zeitraster und Erinnerung", "demo");
  add(cal + "default_appointment_period", "Dauer in Minuten", 30, [1,120]);
  add(cal + "default_zoom_level", "Zeitraster", 30, minutes([5,6,10,15,30,60]));
  add(cal + "default_reminder", "Erinnerung voreinstellen", true);
  add(cal + "default_reminder_time", "Minuten vor Beginn", 15, [0,40320]);

  add = group("Lesen und Datenschutz", "envelope", "Lesebestätigungen und externe Inhalte", "account");
  add(mail + "readreceipt_handling", "Lesebestätigungen senden", "ask",
    [["ask","Nachfragen"],["always","Immer"],["never","Nie"]]);
  add(mail + "readflag_time_enable", "Automatisch als gelesen markieren", true);
  add(mail + "readflag_time", "Verzögerung in Sekunden", 0, [0,86400]);
  add(mail + "use_html_email_preview", "E-Mails als HTML anzeigen", true);
  add(mail + "block_external_content", "Externe Inhalte blockieren", true);
  add(mail + "block_tracking_elements", "Tracking blockieren", "except_safe_senders",
    [["always","Immer"],["except_safe_senders","Außer bei sicheren Absendern"],["never","Nie"]]);
  add = group("Versand und Adressen", "sent", "Editor, Empfänger und Anlagen", "account");
  add(mail + "dialogs/mailcreate/use_html_editor", "HTML-Editor verwenden", true);
  add(main + "default_font", "Standardschrift", "tahoma,arial,helvetica,sans-serif", families);
  add(main + "default_font_size", "Schriftgröße", "2.1", Object.keys(fontSizes).sort().map(key => [key,fontSizes[key] + " pt"]));
  add(mail + "always_show_from_email", "Absenderadresse immer anzeigen", false);
  add(mail + "always_request_readreceipt", "Lesebestätigung anfordern", false);
  add(mail + "attachment_reminder_enable", "An fehlende Anlagen erinnern", false);
  add(mail + "suggest_from_history", "Empfänger aus Verlauf vorschlagen", true);
  add(mail + "suggest_from_directory", "Empfänger aus Adressbuch vorschlagen", false);
  add(mail + "close_on_respond", "Original beim Antworten schließen", true);
  add = group("Unterhaltungen", "reply", "Gruppierung und Vorschau", "account");
  add(mail + "enable_conversation_view", "Nachrichten als Unterhaltung anzeigen", false);
  add(mail + "expand_single_conversation", "Einzelne Unterhaltung aufklappen", false);
  add(mail + "enable_conversation_preview", "Unterhaltungsvorschau anzeigen", true);
  add = group("Besprechungen", "cal", "Einladungen und ganztägige Termine", "account");
  add(cal + "default_allday_busy_status", "Ganztägige Termine anzeigen als", 0,
    [[0,"Frei"],[1,"Mit Vorbehalt"],[2,"Gebucht"],[3,"Abwesend"],[4,"Anderswo tätig"]]);
  add(cal + "default_allday_reminder_time", "Erinnerung in Minuten vor Tagesbeginn", 1080, [0,40320]);
  add(cal + "remove_meetingrequest_on_calendar_response", "Einladung nach Antwort entfernen", false);
  add(mail + "resolve_location_as_resource", "Ort als Ressource auflösen", false);
  add(cal + "default_merge_state", "Kalender zusammenführen", false);
  add = group("Desktop-Mitteilungen", "bell", "E-Mail, Erinnerungen und Ton", "account");
  const notifiers = [["none","Aus"],["toast","In der App"],["desktopnotifier","Desktop"]];
  add(main + "notifier/info/newmail/value", "Neue E-Mail", "toast", notifiers, "newmail");
  add(main + "notifier/info/reminder/value", "Terminerinnerungen", "none", notifiers, "reminder");
  add(main + "desktop_notification/autohide_enable", "Automatisch ausblenden", false);
  add(main + "desktop_notification/disable_sound", "Ton ausschalten", false);
  add(main + "reminder/default_snooze_time", "Erneut erinnern nach Minuten", 5, [0,40320]);

  // Managed by the sidebar, outside the settings form.
  fields.push({path:"contexts/hierarchy/store_order", key:"store_order", scope:"account", choices:"stores", initial:[]});
  const defaults = Object.fromEntries(fields.map(f => [f.key, f.initial]));
  const numeric = f => typeof f.choices?.[0] === "number";
  const editable = (f, demo) => f.scope === "mobile" || (demo && f.scope === "demo");
  function validSwipes(value) {
    const key = /^[0-9a-f]{64}$/;
    const action = v => typeof v === "string" && (/^(move|read|flag|wastebasket|archive|none)$/.test(v) ||
      (v.startsWith("to:") && key.test(v.slice(3))));
    return !!value && typeof value === "object" && !Array.isArray(value) &&
      Object.entries(value).every(([id, pair]) => key.test(id) && pair && Object.keys(pair).length === 2 &&
        action(pair.left) && action(pair.right));
  }
  function valid(f, value) {
    if (f.choices === "color") return VigTheme.valid(value);
    if (f.choices === "stores") return Array.isArray(value) && new Set(value).size === value.length &&
      value.every(id => typeof id === "string" && id.length > 0 && id === id.toLowerCase());
    if (f.choices === "swipes") return validSwipes(value);
    if (f.choices === "days") return Array.isArray(value) && value.length > 0 && value.length <= 7 &&
      new Set(value).size === value.length && value.every(n => Number.isInteger(n) && n >= 0 && n <= 6);
    if (f.choices === "time") return Number.isInteger(value) && value >= 0 && value < 1440;
    if (numeric(f)) return Number.isInteger(value) && value >= f.choices[0] && value <= f.choices[1];
    if (f.choices) return f.choices.some(([key]) => value === key);
    return typeof value === "boolean";
  }
  function project(tree) {
    const root = tree?.grommunio?.v1 ?? tree?.zarafa?.v1;
    if (!root || typeof root !== "object" || Array.isArray(root)) {
      if (tree && typeof tree === "object" && !Object.keys(tree).length) return {};
      throw Error("Einstellungen fehlen");
    }
    const result = {};
    // The desktop sorter uses the language part of e.g. de_DE.UTF-8.
    const language = root.main?.language;
    if (typeof language === "string" && /^[a-z]{2,3}(?:[_-]|$)/i.test(language)) {
      result.folderLanguage = language.split(/[_-]/, 1)[0].toLowerCase();
    }
    for (const f of fields) {
      const value = accountPath(f).split("/").reduce((o,k) => o?.[k], root);
      // PHP serialises an empty associative array as [] after a reset.
      if (f.key === "default_font_size" && typeof value === "number" && valid(f,String(value))) result[f.key] = String(value);
      else if (f.choices === "swipes" && Array.isArray(value) && !value.length) result.swipes = {};
      else if (valid(f, value)) result[f.key] = value;
    }
    return result;
  }

  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  function accountPath(f) {
    return f.path.replace(/^mobile\//, "vig_mobile/");
  }

  // Never send the whole tree or overwrite a concurrent desktop edit.
  function patch(previous, edits, latest) {
    const setting = [];
    for (const [key,value] of Object.entries(edits)) {
      const field = fields.find(f => f.key === key);
      if (!field || !valid(field, value)) throw Error("Ungültige Einstellung");
      if (same(latest[key], value)) continue;
      if (!same(previous[key], latest[key])) throw Error("Konflikt");
      setting.push({path:"grommunio/v1/" + accountPath(field), value});
    }
    const combined = {...defaults,...latest,...edits};
    if (combined.start_working_hour >= combined.end_working_hour) throw Error("Konflikt");
    return setting;
  }

  function differences(values, base, demo, central = false) {
    const result = {};
    for (const f of fields) {
      const value = values?.[f.key];
      if ((central || editable(f, demo)) && valid(f, value) && !same(value, base[f.key])) {
        result[f.key] = value;
      }
    }
    return result;
  }

  // Account settings use hashed keys, separate from the optional login name.
  async function digest(text) {
    const data = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, "0")).join("");
  }
  async function storage(source, mailboxOwner) {
    let prefix;
    try {
      if (source.checkSession && source.account) {
        // Only calendar preferences opt into the primary mailbox's identity.
        prefix = mailboxOwner ? "vig.mobile.owner." + await digest(mailboxOwner) :
          "vig.mobile.1." + await digest(source.account);
      }
      else if (source.save && globalThis.crypto?.subtle) prefix = "vig.mobile.demo.1";
    } catch { /* No persistent storage without an isolated namespace. */ }
    return {
      async id(parts) {
        const key = JSON.stringify(parts);
        return prefix ? digest(prefix + key) : key;
      },
      read(name) {
        try { return prefix && JSON.parse(localStorage.getItem(prefix + "." + name)); }
        catch { return null; }
      },
      write(name, value) {
        if (!prefix) return false;
        try {
          localStorage.setItem(prefix + "." + name, JSON.stringify(value));
          return true;
        } catch { return false; }
      }
    };
  }

  function mount(source, store, node, icon, apply, notice, gestures) {
    const $ = id => document.getElementById(id);
    const demo = !!source.save;
    const container = $("prefs-groups");
    const central = !!source.saveSettings;
    const initial = central ? {...defaults, page_size:50, enable_live_scroll:true, use_english_abbreviations:true, undo:false} : defaults;
    let profile = {}, values, staged, failed = false, disposed = false, saving = false, revision = 0;
    const search = $("prefs-search");
    const error = $("prefs-error");
    const save = $("prefs-save");

    // One observer per mailbox. A staged choice previews immediately, and
    // closing the form restores the saved choice even after an OS change.
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
    function applyScheme() {
      const mode = disposed ? "light" : (staged ?? values)?.color_scheme;
      const dark = mode === "dark" || (mode === "system" && systemDark.matches);
      const root = document.documentElement;
      root.toggleAttribute("data-dark", dark);
      document.querySelector('meta[name="theme-color"]').content =
        dark ? "#17191f" : root.style.getPropertyValue("--primary") || VigTheme.initial;
    }
    systemDark.addEventListener("change", applyScheme);
    function install(data) {
      profile = data;
      values = {...initial, ...data};
      if (values.start_working_hour >= values.end_working_hour) {
        values.start_working_hour = defaults.start_working_hour;
        values.end_working_hour = defaults.end_working_hour;
      }
      VigTheme.apply(values.accent_color);
      applyScheme();
      apply(values);
    }

    async function init() {
      if (!central) return install(differences(store.read("preferences"), {}, demo));
      const version = ++revision;
      try {
        const data = await source.settings();
        if (disposed || version !== revision || saving) return;
        failed = false;
        if (!values || !same(profile,data)) install(data);
      } catch {
        if (disposed || version !== revision) return;
        failed = true;
        if (!values) install({});
      }
    }

    async function refresh() {
      if (central && !staged && !saving && !disposed) await init();
    }

    async function commit(next) {
      if (disposed || saving || failed) throw Error("Nicht verfügbar");
      saving = true;
      revision++;
      try {
        const edits = differences(next, values, demo, central);
        if (!central) {
          const local = differences(next, initial, demo);
          const saved = store.write("preferences", local);
          install(local);
          return saved;
        }
        const confirmed = await source.saveSettings(profile, edits);
        if (!disposed) install(confirmed);
        return true;
      } finally { saving = false; }
    }

    function saveSwipes(swipes) {
      return commit({...values, swipes});
    }

    function resetValues() {
      if (!central) return {...initial};
      const next = {...values};
      for (const field of fields) if (field.path.startsWith("mobile/")) next[field.key] = initial[field.key];
      return next;
    }

    function update() {
      applyScheme();
      let message = "";
      if (!VigTheme.valid(staged.accent_color)) message = "Bitte einen sechsstelligen Farbcode wie #00796B eingeben.";
      else if (!staged.working_days.length) message = "Wähle mindestens einen Arbeitstag.";
      else if (!(staged.start_working_hour < staged.end_working_hour)) message = "Das Arbeitsende muss nach dem Arbeitsbeginn liegen.";
      else {
        const invalid = fields.find(f => (central || editable(f, demo)) && !valid(f, staged[f.key]));
        if (invalid) message = invalid.label + " muss zwischen " + invalid.choices[0] + " und " + invalid.choices[1] + " liegen.";
      }
      error.textContent = message;
      error.hidden = !message;
      save.disabled = failed || saving || !!message || same(staged, values);
      $("prefs-reset").disabled = failed || saving || same(staged, resetValues());
    }

    function control(f) {
      const value = staged[f.key];
      const row = node("div", "pref-row");
      row.dataset.search = f.label.toLocaleLowerCase("de");
      if (f.key === "color_scheme") row.dataset.search += " hell dunkel dark mode nacht farbmodus gerät system automatisch";
      if (f.choices === "color") {
        row.dataset.search += " farbcode design theme";
        VigTheme.control(row, value, next => { staged.accent_color = next; update(); }, node);
      } else if (f.choices === "swipes") {
        row.classList.add("swipe-fields");
        gestures.fields(row, value, next => { staged.swipes = next; update(); });
      } else if (f.choices === "days") {
        row.append(node("span", "", f.label));
        const strip = node("div", "workdays");
        for (const [day, label] of days) {
          const button = node("button", "", label.slice(0, 2));
          button.setAttribute("aria-label", label);
          button.setAttribute("aria-pressed", String(value.includes(day)));
          button.onclick = () => {
            const selected = staged[f.key];
            staged[f.key] = selected.includes(day) ? selected.filter(n => n !== day) : [...selected, day];
            button.setAttribute("aria-pressed", String(staged[f.key].includes(day)));
            update();
          };
          strip.append(button);
        }
        row.append(strip);
      } else {
        const id = "pref-" + f.key;
        const label = node("label", "", f.label);
        const select = Array.isArray(f.choices) && !numeric(f);
        const input = node(select ? "select" : "input");
        label.htmlFor = input.id = id;
        if (select) {
          // 30 is the old demo page size. Preserve it if received, but do
          // not offer it as a new choice outside the desktop range.
          const choices = central && f.key === "page_size" && value !== 30 ? f.choices.slice(1) : f.choices;
          for (const [key, name] of choices) input.add(new Option(name, String(key), false, key === value));
          input.onchange = () => { staged[f.key] = choices[input.selectedIndex][0]; update(); };
        } else if (f.choices === "time") {
          input.type = "time";
          input.value = new Date(value * 60000).toISOString().slice(11,16);
          input.oninput = () => { staged[f.key] = input.valueAsNumber / 60000; update(); };
        } else if (numeric(f)) {
          input.type = "number";
          input.inputMode = "numeric";
          [input.min, input.max] = f.choices;
          input.value = value;
          input.oninput = () => { staged[f.key] = input.valueAsNumber; update(); };
        } else {
          input.type = "checkbox";
          input.setAttribute("role", "switch");
          input.checked = value;
          input.onchange = () => { staged[f.key] = input.checked; update(); };
        }
        row.append(label, input);
      }
      return row;
    }

    function filter() {
      const term = search.value.toLocaleLowerCase("de").trim();
      let count = 0;
      for (const group of container.querySelectorAll("details")) {
        const match = group.dataset.search.includes(term);
        let matches = 0;
        for (const row of group.querySelectorAll(".pref-row")) {
          row.hidden = !match && !row.dataset.search.includes(term);
          if (!row.hidden) matches++;
        }
        group.hidden = !matches;
        if (term && matches) group.open = true;
        else if (!term) group.open = false;
        count += matches;
      }
      for (const section of container.children) section.hidden = !section.querySelector("details:not([hidden])");
      const tools = $("account-tools");
      if (source.absence) {
        for (const button of tools.querySelectorAll("button")) {
          button.hidden = !button.textContent.toLocaleLowerCase("de").includes(term) ||
            (button.id === "signatures" && !source.getSignatures);
          if (!button.hidden) count++;
        }
        tools.hidden = !tools.querySelector("button:not([hidden])");
      }
      $("prefs-empty").hidden = !!count;
      $("prefs-reset").hidden = !!term;
    }

    function draw() {
      container.replaceChildren();
      for (const accountOnly of [false,true]) {
        if (accountOnly && !central) continue;
        const block = node("div", "pref-block");
        block.append(node("h2", "", accountOnly ? "Weitere grommunio-Einstellungen" : central ? "Mail und Kalender" : "Auf diesem Gerät"));
        if (accountOnly) block.append(node("p", "", "Diese Optionen gelten auch für grommunio Web."));
        for (const group of groups) {
          if ((group.scope === "account") !== accountOnly) continue;
          const details = node("details");
          details.dataset.search = (group.title + " " + group.hint).toLocaleLowerCase("de");
          const summary = node("summary");
          const title = node("span", "", group.title);
          title.append(node("small", "", group.hint));
          summary.append(icon(group.symbol), title, icon("down"));
          details.append(summary, ...group.fields.map(control));
          block.append(details);
        }
        container.append(block);
      }
      filter();
      update();
    }
    async function open() {
      search.value = "";
      save.disabled = true;
      $("prefs-reset").hidden = $("prefs-retry").hidden = error.hidden = true;
      $("prefs-info").textContent = "Einstellungen werden geladen …";
      $("prefs-back").focus();
      if (central) await init();
      if (disposed || $("preferences").hidden) return;
      $("prefs-retry").hidden = !failed;
      if (failed) {
        $("prefs-info").textContent = "Kontoeinstellungen konnten nicht geladen werden. Bitte erneut versuchen.";
        return;
      }
      staged = {...values};
      $("prefs-info").textContent = central ?
        "Speichern ändert dein Konto auch am Desktop. Wischgesten und mobile Ansichten gelten nur für VIG Mobile. Mobile Entwürfe speicherst du manuell." :
        "Deine Auswahl gilt für die Demo in diesem Browser.";
      draw();
      $("prefs-scroll").scrollTop = 0;
    }
    function close() {
      VigTheme.apply(disposed ? VigTheme.initial : values?.accent_color);
      revision++;
      staged = null;
      applyScheme();
      container.replaceChildren();
      container.inert = false;
      search.value = "";
    }
    $("prefs-retry").onclick = () => {
      if (staged && !confirm("Ungespeicherte Eingaben verwerfen und neu laden?")) return;
      close();
      open();
    };
    $("prefs-back").onclick = () => history.back();
    search.oninput = () => { if (staged) filter(); };
    $("prefs-reset").onclick = () => {
      if (!staged || saving) return;
      staged = resetValues();
      draw();
      $("prefs-scroll").scrollTop = 0;
      $("prefs-info").textContent = "Zum Zurücksetzen der mobilen Optionen auf „Speichern“ tippen. Die Ordnerliste bleibt erhalten.";
    };
    save.onclick = async () => {
      if (disposed || !staged || save.disabled) return;
      const editing = staged;
      save.disabled = container.inert = true;
      save.textContent = "Speichert …";
      try {
        const saved = await commit(editing);
        if (disposed || staged !== editing) return;
        window.addEventListener("popstate", () => {
          if (!disposed) notice(saved ? "Einstellungen gespeichert" : "Browserspeicher gesperrt. Änderungen gelten bis zum Neuladen.");
        }, { once: true });
        history.back();
      } catch (reason) {
        if (disposed || staged !== editing) return;
        error.textContent = reason.message === "Konflikt" ? "Diese Einstellung wurde auch in grommunio geändert. Bitte neu laden." :
          "Speichern nicht bestätigt. Bitte vor einem neuen Versuch den Stand neu laden.";
        error.hidden = $("prefs-retry").hidden = false;
        $("prefs-scroll").scrollTop = 0;
        failed = true;
      } finally {
        save.textContent = "Speichern";
        container.inert = false;
      }
    };
    function saveOrder(order) {
      return commit({...values, store_order:order});
    }

    return { init, refresh, open, close, saveSwipes, saveOrder, clear() {
      disposed = true;
      systemDark.removeEventListener("change", applyScheme);
      close();
      values = profile = null;
    } };
  }
  return { mount, storage, defaults, project, differences, patch, weekdays, families, fontSizes };
})();
if (typeof module !== "undefined") module.exports = VigSettings;
