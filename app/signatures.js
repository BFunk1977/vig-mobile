"use strict";

const VigSignatures = (() => {
  const base = "grommunio/v1/contexts/mail/signatures/";
  const defaults = {new_message:"Neue E-Mails",replyforward_message:"Antworten und Weiterleitungen"};
  const keys = Object.keys(defaults);
  const fields = ["name","content","isHTML"];
  function profile(raw) {
    // IDs are millisecond timestamps in the desktop editor. PHP can return
    // either a map or an empty array after the final signature was deleted.
    const all = {};
    for (const [id,row] of Object.entries(raw?.all || {})) {
      if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)) ||
          typeof row?.content !== "string") throw Error("Signatur unbekannt");
      all[id] = {name:typeof row.name === "string" ? row.name : "",content:row.content,
        isHTML:row.isHTML === true || Number(row.isHTML) === 1};
    }
    const result = {all};
    for (const key of keys) {
      const id = Number(raw?.[key]);
      result[key] = Object.hasOwn(all,id) ? id : 0;
    }
    return result;
  }

  const same = (a,b) => JSON.stringify(profile(a)) === JSON.stringify(profile(b));

  function patch(previous,next) {
    const before = profile(previous), after = profile(next);
    const set = [], remove = [];
    for (const [id,row] of Object.entries(after.all)) {
      const old = before.all[id];
      if (!old) set.push({path:base+"all/"+id,value:row});
      else for (const key of fields) {
        if (row[key] !== old[key]) set.push({path:base+"all/"+id+"/"+key,value:row[key]});
      }
    }
    for (const id of Object.keys(before.all)) {
      if (!after.all[id]) remove.push(base+"all/"+id);
    }
    for (const key of keys) {
      if (before[key] === after[key]) continue;
      if (after[key]) set.push({path:base+key,value:after[key]});
      else remove.push(base+key);
    }
    const actions = {};
    if (remove.length) actions.delete = {setting:remove};
    if (set.length) actions.set = {setting:set};
    return actions;
  }

  function mount(source,node,notice) {
    const $ = id => document.getElementById(id);
    const panel = $("signature-panel"), body = $("signature-body"), title = $("signature-title");
    $("signatures").hidden = !source.getSignatures;
    let version = 0, snapshot, editor, busy = false, disposed = false;
    let changed = () => false;
    function disposeEditor() {
      editor?.remove();
      editor = null;
    }
    function page(heading) {
      version++;
      disposeEditor();
      changed = () => false;
      title.textContent = heading;
      body.replaceChildren();
      panel.scrollTop = 0;
      return version;
    }
    function clear() {
      snapshot = null;
      page("Signaturen");
      panel.close();
    }
    function dismiss() {
      if (!busy && (!changed() || confirm("Ungespeicherte Signaturänderungen verwerfen?"))) clear();
    }
    panel.querySelector("header button").onclick = dismiss;
    panel.oncancel = event => { event.preventDefault(); dismiss(); };
    panel.onclick = event => {
      if (event.target === panel && event.clientY < panel.getBoundingClientRect().top) dismiss();
    };
    function control(tag,id,label) {
      const wrap = node("label","",label);
      const input = node(tag);
      input.id = id;
      input.autocomplete = "off";
      wrap.append(input);
      body.append(wrap);
      return input;
    }
    function button(id,label,fn,style="primary") {
      const item = node("button",style,label);
      item.id = id;
      item.onclick = fn;
      body.append(item);
      return item;
    }
    function error(message) {
      const alert = $("signature-error") || node("p","danger");
      alert.id = "signature-error";
      alert.setAttribute("role","alert");
      alert.textContent = message;
      body.append(alert);
      alert.scrollIntoView({block:"nearest"});
    }
    async function open() {
      if (busy || disposed) return;
      const v = page("Signaturen");
      panel.showModal();
      body.textContent = "Signaturen werden geladen …";
      try {
        const data = await source.getSignatures();
        if (version !== v) return;
        snapshot = data;
        list();
      } catch {
        if (version === v) body.textContent = "Signaturen konnten nicht geladen werden. Bitte erneut öffnen.";
      }
    }
    async function save(next) {
      if (busy || disposed) return;
      const v = version;
      body.inert = busy = true;
      try {
        const data = await source.saveSignatures(snapshot,next);
        if (v !== version) return;
        snapshot = data;
        list();
        const done = node("p","signature-done","Signaturen gespeichert");
        done.setAttribute("role","status");
        body.prepend(done);
      } catch (reason) {
        if (v === version) error(reason.message === "Konflikt" ?
          "Die Signaturen wurden zwischenzeitlich geändert. Bitte neu öffnen und prüfen." :
          "Speicherung nicht bestätigt. Bitte Signaturen neu öffnen und prüfen.");
      } finally { body.inert = busy = false; }
    }

    function list() {
      page("Signaturen");
      body.append(node("p","signature-info",source.checkSession ?
        "Änderungen gelten auch in grommunio Web." : "Die Demo merkt sich Signaturen bis zum Neuladen."));
      const entries = Object.entries(snapshot.all);
      const editButtons = [];
      for (const [id,row] of entries) {
        const item = button("sig-row-"+id,row.name || "Signatur "+id,()=>edit(id),"signature-entry");
        item.append(node("small","",row.isHTML ? "HTML" : "Text"));
        editButtons.push(item);
      }
      editButtons.push(button("sig-new","+ Neue Signatur",()=>edit(null),"link"));
      if (!entries.length) return;
      body.append(node("h3","","Automatisch einfügen"));
      const combos = {};
      for (const key of keys) {
        const select = combos[key] = control("select","sig-"+key,defaults[key]);
        select.add(new Option("Keine",0));
        for (const [id,row] of entries) select.add(new Option(row.name || "Signatur "+id,id));
        select.value = String(snapshot[key]);
        select.onchange = () => {
          body.querySelector(".signature-done")?.remove();
          saveDefaults.disabled = !changed();
          for (const item of editButtons) item.disabled = changed();
        };
      }
      changed = () => keys.some(key => snapshot[key] !== Number(combos[key].value));
      const saveDefaults = button("sig-defaults","Auswahl speichern",() => {
        const next = structuredClone(snapshot);
        for (const key of keys) next[key] = Number(combos[key].value);
        save(next);
      });
      saveDefaults.disabled = true;
    }

    function edit(id) {
      const v = page(id ? "Signatur bearbeiten" : "Neue Signatur");
      const original = snapshot.all[id] || {name:"",content:"",isHTML:false};
      const name = control("input","sig-name","Name");
      name.maxLength = 100;
      name.value = original.name;
      name.placeholder = "z. B. Geschäftlich";
      const html = control("input","sig-html","Formatierter Text");
      html.type = "checkbox";
      html.checked = original.isHTML;
      html.parentElement.hidden = !source.checkSession;
      const text = control("textarea","sig-text","Signatur");
      text.placeholder = "Viele Grüße";
      text.value = original.isHTML ? "" : original.content;
      const editorBox = node("div","signature-editor");
      body.append(editorBox);
      const logo = node("input");
      logo.type = "file";
      logo.accept = "image/png,image/jpeg,image/gif,image/webp";
      logo.hidden = true;
      body.append(logo);
      const addLogo = button("sig-logo","Bild hinzufügen",()=>logo.click(),"link");
      body.append(node("p","signature-info","Platzhalter wie {%displayname} und {%primary_email} werden beim Schreiben ersetzt."));
      const use = {};
      for (const key of keys) {
        use[key] = control("input","sig-use-"+key,"Für " + (key === "new_message" ? "neue E-Mails" : "Antworten und Weiterleitungen"));
        use[key].type = "checkbox";
        use[key].checked = !!id && snapshot[key] === Number(id);
      }

      let initialHTML, modeVersion = 0, ready = false, switched = false;
      const keep = new Map();
      const different = () => switched || html.checked !== original.isHTML ||
        (html.checked ? ready && editor.getContent() !== initialHTML : text.value !== original.content);
      changed = () => name.value !== original.name || different() ||
        keys.some(key => use[key].checked !== (!!id && snapshot[key] === Number(id)));

      // An untouched signature is never reserialized. For an HTML edit only
      // return supported formatting. Restore external images in an inert
      // template, without ever making an image request from this dialog.
      function content() {
        if (!html.checked) return text.value;
        const fragment = document.createElement("template");
        fragment.innerHTML = editor.getContent();
        for (const el of fragment.content.querySelectorAll("span[data-vig-image]")) {
          const image = keep.get(el.dataset.vigImage);
          if (!image) throw Error();
          const img = fragment.content.ownerDocument.createElement("img");
          img.setAttribute("src",image.src);
          img.alt = image.alt;
          el.replaceWith(img);
        }
        const safe = VigContent.outgoing(fragment.innerHTML);
        const output = document.createElement("template");
        output.innerHTML = safe.innerHTML;
        for (const label of output.content.querySelectorAll("span[data-vig-image]")) {
          const img = output.content.ownerDocument.createElement("img");
          img.setAttribute("src",label.dataset.vigImage);
          img.alt = label.dataset.vigAlt;
          label.replaceWith(img);
        }
        return output.innerHTML;
      }

      const submit = button("sig-save","Speichern",() => {
        if (!name.value.trim()) { name.focus(); return error("Bitte einen Namen eingeben."); }
        const key = id || String(Date.now());
        if (!id && Object.hasOwn(snapshot.all,key)) return error("Bitte erneut speichern.");
        let value;
        try { value = different() ? content() : original.content; }
        catch { return error("Ein Bild kann nicht übernommen werden. Bitte das Bild prüfen."); }
        if (!value.trim()) return error("Bitte den Signaturtext eingeben.");
        if (value.length > 2000000) return error("Signatur zu groß. Bitte ein kleineres Bild verwenden.");
        const next = structuredClone(snapshot);
        next.all[key] = {name:name.value.trim(),content:value,isHTML:html.checked};
        for (const k of keys) {
          if (use[k].checked) next[k] = Number(key);
          else if (next[k] === Number(key)) next[k] = 0;
        }
        save(next);
      });
      button("sig-cancel","Zurück",() => {
        if (!changed() || confirm("Änderungen verwerfen?")) list();
      },"link");
      if (id) button("sig-delete","Signatur löschen",() => {
        if (!confirm("„"+(original.name || "Signatur")+"“ und ihre Standardauswahl löschen?")) return;
        const next = structuredClone(snapshot);
        delete next.all[id];
        for (const key of keys) if (next[key] === Number(id)) next[key] = 0;
        save(next);
      },"danger");

      async function format(initial) {
        const generation = ++modeVersion;
        const current = () => v === version && generation === modeVersion;
        ready = false;
        text.parentElement.hidden = html.checked;
        editorBox.hidden = !html.checked;
        submit.disabled = html.disabled = html.checked;
        addLogo.hidden = true;
        if (!html.checked) return;
        const target = node("textarea");
        target.id = "sig-rich";
        editorBox.replaceChildren(node("p","signature-info","Externe Bilder bleiben beim Bearbeiten als Platzhalter erhalten. Komplexe Formatierungen können sich ändern."),target);
        try {
          const markup = initial ? VigContent.outgoing(original.content) : node("div","",text.value);
          keep.clear();
          for (const el of markup.querySelectorAll("[data-vig-image]")) {
            const key = String(keep.size);
            keep.set(key,{src:el.dataset.vigImage,alt:el.dataset.vigAlt});
            el.dataset.vigImage = key;
            delete el.dataset.vigAlt;
          }
          const api = await loadMobileEditor();
          if (!current()) return;
          const [instance] = await api.init({
            target,base_url:new URL("/web/client/tinymce",location.href).href,suffix:".min",license_key:"gpl",
            language:"de",language_url:new URL("/web/client/tinymce-languages/de.js",location.href).href,
            plugins:"lists", toolbar:"bold italic underline | bullist numlist | undo redo | removeformat",
            menubar:false,statusbar:false,branding:false,promotion:false,resize:false,contextmenu:false,
            height:215,width:"100%",paste_as_text:true,paste_data_images:false,paste_block_drop:true,automatic_uploads:false,
            invalid_elements:"script,style,iframe,object,embed,form,input,button,video,audio,svg,math",
            relative_urls:false,remove_script_host:false,convert_urls:false,
            content_style:"body{font:16px/1.45 Arial,sans-serif;margin:12px;overflow-wrap:anywhere}p{margin:0}img{max-width:100%;height:auto}",
            setup(instance) { if (current()) editor = instance; }
          });
          if (!current()) { instance?.remove(); return; }
          if (!instance?.initialized) throw Error();
          instance.setContent(initial ? markup.innerHTML : markup.innerHTML.replace(/\r?\n/g,"<br>"));
          instance.undoManager.clear();
          initialHTML = instance.getContent();
          ready = true;
          submit.disabled = html.disabled = addLogo.hidden = false;
        } catch {
          if (!current()) return;
          disposeEditor();
          if (!initial) { html.checked = false; format(false); }
          error("Formatierte Signatur kann nicht geladen werden. Die gespeicherte Fassung bleibt erhalten.");
        }
      }
      logo.onchange = () => {
        const file = logo.files[0];
        logo.value = "";
        if (!file || !ready) return;
        if (file.size > 512*1024 || !/^image\/(png|gif|webp|jpeg)$/i.test(file.type)) {
          return error("Bitte ein Bild mit höchstens 512 KB wählen.");
        }
        const reader = new FileReader(), instance = editor;
        reader.onload = () => {
          if (v !== version || editor !== instance || busy) return;
          const image = node("img");
          image.src = reader.result;
          image.alt = file.name;
          instance.insertContent(image.outerHTML);
        };
        reader.onerror = () => { if (v === version) error("Bild konnte nicht geladen werden."); };
        reader.readAsDataURL(file);
      };
      html.onchange = () => {
        if (!html.checked && ready) {
          if (!confirm("Als Klartext weiterbearbeiten? Bilder und Formatierungen entfallen.")) {
            html.checked = true;
            return;
          }
          text.value = editor.getContent({format:"text"});
          disposeEditor();
        }
        switched = true;
        format(false);
      };
      format(true);
      if (!id) name.focus();
    }
    $("signatures").onclick = open;
    return {clear() { disposed = true; clear(); }};
  }
  return {profile,patch,same,mount};
})();
if (typeof module !== "undefined") module.exports = VigSignatures;
