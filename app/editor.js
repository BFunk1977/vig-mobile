"use strict";

const loadMobileEditor = (() => {
  let library;
  return function loadTiny() {
    if (!library) library = new Promise((resolve,reject) => {
      const script = document.createElement("script");
      script.src = "/web/client/tinymce/tinymce.min.js";
      script.onload = () => window.tinymce ? resolve(window.tinymce) : reject(Error());
      script.onerror = () => { library = null; reject(Error()); };
      document.head.append(script);
    });
    return library;
  };
})();

// Files stay in this document until the user saves or confirms sending.
// The mobile app reuses the TinyMCE distribution already served by Web.
function mountEditor(source, node, icon, changed) {
  const $ = id => document.getElementById(id);
  const plain = $("content"), rich = $("formatted"), toggle = $("rich-mode");
  const status = $("editor-status"), tray = $("outgoing-files");
  let files = [], images = new Map(), editor, loading, generation = 0;
  let pending, defaultStyle;
  const retained = new Map();
  const online = !!source.submitMail;
  toggle.hidden = !online;

  function report(message = "") {
    status.hidden = !message;
    status.textContent = message;
  }

  function draw() {
    tray.replaceChildren();
    for (const file of files) {
      const row = node("div","outgoing-file");
      const title = node("span","ellipsis", file.name);
      const size = file.size < 1048576 ? Math.ceil(file.size/1024) + " KB" :
        (file.size/1048576).toLocaleString("de-DE",{maximumFractionDigits:1}) + " MB";
      const remove = node("button");
      remove.setAttribute("aria-label",file.name + " entfernen");
      remove.append(icon("close"));
      remove.onclick = () => {
        files = files.filter(value => value !== file);
        changed();
        draw();
      };
      row.append(icon(file.type.startsWith("image/") ? "photo" : "clip"),title,node("small","",size),remove);
      tray.append(row);
    }
  }

  function picker(button, input, select) {
    $(button).onclick = () => $(input).click();
    $(input).onchange = () => {
      const selected = [...$(input).files];
      $(input).value = "";
      if (selected.length && !$("editor").hidden && !$("editor").inert) select(selected);
    };
  }
  function attach(selected) {
    files.push(...selected);
    draw();
    changed();
  }
  picker("pick-file","file-picker",attach);
  picker("pick-photo","photo-picker",attach);
  picker("embed-photo","embed-picker",selected => {
    if (!editor) return;
    for (const file of selected) {
      if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) {
        report("Dieses Bildformat bitte als Datei anhängen.");
        continue;
      }
      const url = URL.createObjectURL(file);
      const cid = crypto.randomUUID() + "@vig-mobile";
      images.set(cid,{file,url});
      const img = document.createElement("img");
      img.dataset.vigId = cid;
      img.src = url;
      img.alt = file.name;
      img.style.maxWidth = "100%";
      img.style.height = "auto";
      editor.focus();
      editor.insertContent(img.outerHTML);
      changed();
    }
  });

  function dispose() {
    generation++;
    loading = false;
    pending?.remove();
    pending = null;
    editor?.remove();
    editor = null;
    $("rich-content").value = "";
    rich.hidden = $("embed-photo").hidden = true;
    plain.hidden = toggle.disabled = false;
    toggle.setAttribute("aria-pressed","false");
    for (const {url} of images.values()) if (url) URL.revokeObjectURL(url);
    retained.clear();
    images.clear();
    report();
  }
  function clear() {
    dispose();
    files = [];
    draw();
  }

  function prepareImages(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const label of template.content.querySelectorAll("span[data-vig-image]")) {
      const key = crypto.randomUUID();
      retained.set(key,{src:label.dataset.vigImage,alt:label.dataset.vigAlt});
      label.dataset.vigImage = key;
      delete label.dataset.vigAlt;
    }
    for (const img of template.content.querySelectorAll("img")) {
      const data = img.getAttribute("src").match(/^data:image\/(gif|png|jpeg|webp);base64,([a-z0-9+/=]+)$/i);
      if (!data) throw Error();
      const cid = crypto.randomUUID() + "@vig-mobile";
      const bytes = Uint8Array.from(atob(data[2]), char => char.charCodeAt(0));
      const file = new File([bytes],"Bild-" + (images.size+1) + "." + data[1],{type:"image/" + data[1]});
      img.dataset.vigId = cid;
      images.set(cid,{file});
    }
    return template.innerHTML;
  }

  async function enable(initialHTML = "") {
    const snapshot = plain.value;
    if (!online || loading || editor) return;
    const version = ++generation;
    toggle.disabled = loading = true;
    report("Formatierung wird geladen …");
    const timeout = setTimeout(failed, 12000);
    function failed() {
      if (version !== generation) return;
      clearTimeout(timeout);
      dispose();
      report("Formatierung nicht verfügbar. Du kannst im Textmodus weiterschreiben.");
    }
    try {
      const api = await loadMobileEditor();
      if (version !== generation) return;
      const base = new URL("/web/client/tinymce", location.href).href;
      rich.hidden = false;
      // Use the local GPL build and its local German translations. Never
      // initialise the full webmail client or pass received HTML to the editor.
      const [ready] = await api.init({
        target:$("rich-content"), base_url:base, suffix:".min", license_key:"gpl",
        language:"de", language_url:new URL("/web/client/tinymce-languages/de.js",location.href).href,
        plugins:"autolink link lists advlist directionality table charmap emoticons anchor searchreplace",
        toolbar:"bold italic underline | undo redo | strikethrough forecolor backcolor removeformat | fontfamily | fontsizeinput | bullist numlist outdent indent | align lineheight ltr rtl | subscript superscript | link anchor vigimage vigmedia | table blockquote charmap emoticons searchreplace",
        toolbar_mode:"sliding", menubar:false, statusbar:false, branding:false, promotion:false,
        mobile:{toolbar_mode:"sliding"}, contextmenu:false, resize:false, height:370, width:"100%",
        browser_spellcheck:true, placeholder:"Nachricht schreiben …", content_css:"default",
        font_family_formats:VigSettings.families.map(([stack,name]) => name + "=" + stack).join(";"),
        font_size_input_default_unit:"pt", forced_root_block_attrs:{style:defaultStyle},
        content_style:"body{font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere;margin:14px}p{margin:0}img{max-width:100%;height:auto}",
        relative_urls:false, remove_script_host:false, link_assume_external_targets:"https",
        paste_as_text:true, paste_data_images:false, paste_block_drop:true, automatic_uploads:false,
        invalid_elements:"script,style,iframe,object,embed,form,input,button,video,audio,svg,math",
        setup(ed) {
          pending = ed;
          ed.ui.registry.addButton("vigimage",{icon:"image",tooltip:"Bild im Text einfügen",
            onAction:() => $("embed-picker").click()});
          ed.ui.registry.addButton("vigmedia",{icon:"embed",tooltip:"Foto oder Video anhängen",
            onAction:() => $("photo-picker").click()});
          ed.on("input change undo redo",() => { if (ed === editor) changed(); });
        }
      });
      clearTimeout(timeout);
      if (version !== generation) { ready?.remove(); return; }
      if (!ready?.initialized) return failed();
      const text = node("div","",plain.value);
      ready.setContent(initialHTML && plain.value === snapshot ? prepareImages(initialHTML) : '<p style="' + defaultStyle + '">' + text.innerHTML.replace(/\r?\n/g,"<br>") + '</p>');
      ready.undoManager.clear();
      editor = ready;
      pending = null;
      plain.hidden = true;
      $("embed-photo").hidden = false;
      toggle.disabled = loading = false;
      toggle.setAttribute("aria-pressed","true");
      report();
    } catch { failed(); }
  }
  toggle.onclick = () => {
    if (!editor) return enable();
    if (!confirm("Zum Textmodus wechseln? Formatierung und eingebettete Bilder gehen verloren. Dateianhänge bleiben erhalten.")) return;
    plain.value = editor.getContent({format:"text"});
    dispose();
    changed();
    plain.focus();
  };

  function collect() {
    if (loading) throw Error("Bitte warten, bis der Editor bereit ist.");
    const attachments = files.map(file => ({file}));
    if (!editor) return {body:plain.value,attachments};
    // Only local, explicitly inserted images can become inline attachments.
    // Avoid parsing the message into the active page or transmitting blob URLs.
    const fragment = document.createElement("template");
    fragment.innerHTML = editor.getContent();
    const seen = new Set();
    for (const img of fragment.content.querySelectorAll("img")) {
      // TinyMCE may replace a blob URL with its own cached URL or a
      // data URL. Match the private marker, never the transient URL.
      const cid = img.dataset.vigId;
      const image = images.get(cid);
      if (!image) throw Error("Bitte das unbekannte Bild entfernen und neu einfügen.");
      img.removeAttribute("data-vig-id");
      img.setAttribute("src","cid:" + cid);
      img.removeAttribute("srcset");
      if (!seen.has(image)) attachments.push({file:image.file,cid});
      seen.add(image);
    }
    for (const label of fragment.content.querySelectorAll("span[data-vig-image]")) {
      const image = retained.get(label.dataset.vigImage);
      if (!image) throw Error("Bildverweis nicht verfügbar.");
      // Construct inside the inert fragment to avoid remote requests.
      const img = fragment.content.ownerDocument.createElement("img");
      img.setAttribute("src",image.src);
      img.alt = image.alt;
      label.replaceWith(img);
    }
    for (const link of fragment.content.querySelectorAll("a[href]")) {
      if (!/^(https?:\/\/|mailto:|tel:|#)/i.test(link.getAttribute("href"))) {
        throw Error("Bitte den Link prüfen. Erlaubt sind Web-, E-Mail-, Telefon- und Sprunglinks.");
      }
    }
    return {body:editor.getContent({format:"text"}),html:fragment.innerHTML,attachments};
  }
  return {clear,collect,report,open(prefs, initial = [], initialHTML = "", draft = false) {
    clear();
    files = [...initial];
    draw();
    defaultStyle = "font-family:" + prefs.default_font + ";font-size:" +
      VigSettings.fontSizes[prefs.default_font_size] + "pt;margin:0";
    if (prefs.use_html_editor || (initialHTML && draft)) enable(initialHTML);
  }};
}
