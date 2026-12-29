"use strict";

// Incoming markup is parsed only in a detached template. Build fresh elements
// from a small vocabulary. No raw element, selector or URL is copied wholesale.
const VigContent = (() => {
  const tags = new Set("div p span b strong em i u s small sub sup h1 h2 h3 h4 h5 h6 br blockquote pre code table thead tbody tfoot tr td th hr ol ul li a center font".split(" "));
  const drop = new Set("style script link meta title head iframe object embed form button input select textarea template noscript audio video".split(" "));
  const styles = ["font-size","font-weight","font-style","text-decoration-line","text-align","color","background-color","vertical-align","border-collapse"];
  const raster = /^image\/(?:png|jpeg|webp|gif)$/i;
  const cid = value => String(value || "").replace(/^<|>$/g,"").trim();
  // Parse isolated style rules, never install a sender's stylesheet. Only
  // simple class names can select an element, and all values go through the
  // same filter as inline styles. Unsupported CSS just loses its formatting.
  function classRules(root) {
    const classes = new Map();
    if (!globalThis.CSSStyleSheet?.prototype.replaceSync) return classes;
    let remaining = 128 * 1024, count = 0;
    function collect(rules, media = false) {
      for (const rule of rules) {
        if (++count > 500) break;
        if (!media && rule.type === CSSRule.MEDIA_RULE) {
          const query = rule.conditionText;
          if (/^(?:(?:only )?screen and )?\((?:max|min)-width: *\d{2,4}px\)$/i.test(query) &&
              matchMedia(query).matches) collect(rule.cssRules,true);
          continue;
        }
        if (rule.type !== CSSRule.STYLE_RULE || rule.selectorText.length > 300) continue;
        for (const part of rule.selectorText.split(",")) {
          const match = /^\.([\w-]{1,60})$/.exec(part.trim());
          if (!match) continue;
          const list = classes.get(match[1]) || [];
          list.push({order:count,values:filtered(rule.style)});
          classes.set(match[1],list);
        }
      }
    }
    for (const node of root.querySelectorAll("style")) {
      const css = node.textContent;
      remaining -= css.length;
      if (remaining < 0 || count > 500) break;
      if (/@import/i.test(css) || (node.media && node.media !== "screen" && node.media !== "all")) continue;
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(css);
        collect(sheet.cssRules);
      } catch { /* Older browsers use inline formatting. */ }
    }
    return classes;
  }

  const spacing = /^(?:padding|margin)-(?:left|right|top|bottom)$/;
  const border = /^border-(?:left|right|top|bottom)-(?:color|width|style|radius)$/;
  const dimension = /^(\d+(?:\.\d+)?)(px|pt|em|%)$/;
  function allowed(name, value) {
    if (!value || value.length > 100) return false;
    if (name === "display") return /^(none|block|inline|inline-block)$/.test(value);
    if (name === "visibility") return /^(visible|hidden)$/.test(value);
    if (name === "font-family") return /^[\w ,'"-]+$/.test(value);
    if (name === "width" || name === "max-width" || name === "font-size" || name === "line-height" ||
        spacing.test(name) || /^border-.*-(width|radius)$/.test(name)) {
      if (name === "line-height" && Number(value) >= 1 && Number(value) <= 3) return true;
      if (name.startsWith("margin-") && value === "auto") return true;
      const match = dimension.exec(value);
      if (!match) return false;
      const size = Number(match[1]), unit = match[2];
      if (name.endsWith("width") && !name.startsWith("border")) return size > 0 && size <= (unit === "%" ? 100 : 1200);
      if (unit === "%") return (name === "font-size" || name === "line-height") && size >= 70 && size <= 220;
      return size <= (unit === "em" ? 3 : 64);
    }
    return (styles.includes(name) || border.test(name)) && /^[\w#.,% ()-]+$/.test(value) &&
      !/(?:url|var|attr|expression|env)\s*\(/i.test(value);
  }

  function filtered(declarations) {
    const values = [];
    for (let i=0;i<Math.min(128,declarations.length);i++) {
      const name = declarations.item(i), value = declarations.getPropertyValue(name);
      if (allowed(name,value)) values.push([name,value,declarations.getPropertyPriority(name)]);
    }
    return values;
  }

  function readerFormat(source, item, classes) {
    const style = item.style, tag = source.localName;
    const attr = name => source.getAttribute(name) || "";
    if (/^(left|right|center|justify)$/i.test(attr("align"))) style.textAlign = attr("align");
    if (/^(top|middle|bottom|baseline)$/i.test(attr("valign"))) style.verticalAlign = attr("valign");
    if (/^(?:#[\da-f]{3,8}|[a-z]{3,20})$/i.test(attr("bgcolor"))) style.backgroundColor = attr("bgcolor");
    if (tag === "font") {
      if (/^(?:#[\da-f]{3,8}|[a-z]{3,20})$/i.test(attr("color"))) style.color = attr("color");
      if (/^[1-7]$/.test(attr("size"))) style.fontSize = [0,11,13,16,18,24,32,40][attr("size")] + "px";
      if (allowed("font-family",attr("face"))) style.fontFamily = attr("face");
    }
    if (tag === "table") {
      for (const key of ["cellpadding","cellspacing"]) {
        if (/^\d{1,2}$/.test(attr(key))) item.setAttribute(key, Math.min(24,Number(attr(key))));
      }
    }
    if (["img","table","td","th"].includes(tag)) {
      const width = /^\d{1,4}$/.test(attr("width")) ? attr("width")+"px" : attr("width");
      if (allowed("width",width)) style.width = width;
    }
    const rules = Array.from(source.classList).slice(0,20).flatMap(name => classes.get(name) || [])
      .sort((a,b) => a.order - b.order).slice(-24);
    rules.push({values:filtered(source.style)});
    for (const {values} of rules) {
      for (const [name,value,priority] of values) {
        if (priority || !style.getPropertyPriority(name)) {
          style.setProperty(name,name === "max-width" ? "min(100%," + value + ")" : value,priority);
        }
      }
    }
    return style.display !== "none" && style.visibility !== "hidden";
  }

  function clean(html, image, reading = false) {
    if (reading && html.length > 5 * 1024 * 1024) throw Error("Nachricht zu komplex");
    const input = document.createElement("template"), result = document.createElement("div");
    input.innerHTML = html;
    const classes = reading ? classRules(input.content) : null;
    let count = 0;
    function copy(from, to, depth) {
      if (depth > (reading ? 160 : 60)) throw Error("Nachricht zu komplex");
      for (const element of from.childNodes) {
        if (++count > 30000) throw Error("Nachricht zu komplex");
        if (element.nodeType === 3) { to.append(element.data); continue; }
        if (element.nodeType !== 1 || element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
        const tag = element.localName;
        if (reading && element.hidden) continue;
        if (reading && tag === "form") { copy(element,to,depth+1); continue; }
        const wrapper = reading && ["article","section","header","footer","main"].includes(tag);
        if (!wrapper && drop.has(tag)) continue;
        if (tag === "img") {
          const img = image?.(element.getAttribute("src") || "", element.getAttribute("alt") || "");
          if (img && (!reading || readerFormat(element,img,classes))) to.append(img);
          continue;
        }
        if (!wrapper && !tags.has(tag)) { copy(element,to,depth+1); continue; }
        const item = document.createElement(wrapper ? "div" : tag === "font" ? "span" : tag);
        if (tag === "a") {
          const url = element.getAttribute("href") || "";
          if (/^(https?:\/\/|mailto:|tel:)/i.test(url) && !/[\u0000-\u001f]/.test(url)) {
            item.href = url;
            item.target = "_blank";
            item.rel = "noopener noreferrer";
          }
        }
        if (tag === "td" || tag === "th") {
          item.colSpan = Math.min(element.colSpan || 1, 32);
          item.rowSpan = Math.min(element.rowSpan || 1, 32);
        }
        if (reading) {
          if (!readerFormat(element,item,classes)) continue;
        } else for (const name of styles) {
          const value = element.style.getPropertyValue(name);
          if (/^[\w#.,% ()-]{1,60}$/.test(value) && !/(?:url|var|attr|expression|env)\s*\(/i.test(value)) {
            item.style.setProperty(name, value);
          }
        }
        if (!reading && tag === "font" && /^#[\da-f]{6}$/i.test(element.color)) item.style.color = element.color;
        copy(element,item,depth+1);
        to.append(item);
      }
    }
    copy(input.content,result,0);
    return result;
  }

  // Keep references inert while editing. Never request a draft or signature
  // image from its sender. Existing CID files stay on the original draft.
  function outgoing(html, cids) {
    return clean(html,(src,alt) => {
      if (/^data:image\/(?:gif|png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(src)) {
        return Object.assign(document.createElement("img"),{alt,src});
      }
      const attached = /^cid:/i.test(src) && cids?.includes(cid(src.slice(4)));
      let remote = false;
      if (/^https:\/\//i.test(src)) {
        const url = new URL(src);
        remote = !url.username && !url.password;
      }
      if (!remote && !attached) throw Error("Bildverweis fehlt");
      const label = document.createElement("span");
      label.contentEditable = "false";
      label.dataset.vigImage = src;
      label.dataset.vigAlt = alt;
      label.textContent = "[" + (alt || (attached ? "Eingebettetes Bild" : "Externes Bild")) + "]";
      return label;
    });
  }

  function plain(element) {
    const copy = element.cloneNode(true);
    for (const img of copy.querySelectorAll("[data-vig-image]")) img.remove();
    for (const p of copy.querySelectorAll("br,p,li,div,tr,blockquote")) p.after("\n");
    return copy.textContent.trim();
  }

  function signature(settings, reply, identity) {
    const key = reply ? "replyforward_message" : "new_message";
    const id = settings?.[key];
    const row = id && settings.all?.[id];
    if (!row) return null;
    const warning = {text:"",warning:"Automatische Signatur unvollständig. Bitte vor dem Versand prüfen."};
    if (typeof row.content !== "string" || row.content.length > 2000000) return warning;
    try {
      let missing = false;
      const content = row.content.replace(/\{%(\w+)\}/gi,(_,key) => {
        const value = {primary_email:identity?.address,displayname:identity?.name}[key.toLowerCase()];
        if (!value || typeof value !== "string") { missing = true; return ""; }
        if (!row.isHTML) return value;
        const text = document.createElement("div");
        text.textContent = value;
        return text.innerHTML.replaceAll('"',"&quot;").replaceAll("'","&#39;");
      });
      const result = missing ? {...warning} : {};
      if (!row.isHTML) return {...result,text:content};
      let markup;
      try { markup = outgoing(content); }
      catch { markup = clean(content); result.warning = warning.warning; }
      return {...result,text:plain(markup),html:markup.innerHTML};
    } catch { return warning; }
  }

  function mount(node) {
    const $ = id => document.getElementById(id);
    const dialog = $("file-preview"), area = $("file-view"), tray = $("attachments");
    const urls = [];
    function url(content,type) {
      const value = URL.createObjectURL(new Blob([content],{type}));
      urls.push(value);
      return value;
    }
    function clear() {
      dialog.close();
      area.replaceChildren();
      $("file-name").textContent = "";
      $("html-mail").replaceChildren();
      $("html-mail").hidden = true;
      $("body").hidden = false;
      $("mail-display").replaceChildren();
      $("mail-display").hidden = true;
      tray.replaceChildren();
      tray.hidden = true;
      while (urls.length) URL.revokeObjectURL(urls.pop());
    }
    function files(list,embedded) {
      tray.replaceChildren();
      tray.hidden = !list.length;
      const group = node("details");
      let count = 0;
      for (const [i,file] of list.entries()) {
        const name = (file.filename || "Anlage " + (i+1)).replace(/[\u0000-\u001f/\\\u202a-\u202e\u2066-\u2069]/g,"_");
        const row = node("div","file-row"), download = node("a","","Herunterladen");
        download.href = url(file.content,"application/octet-stream");
        download.download = name;
        const bytes = new Uint8Array(file.content);
        const info = node("span","",name + " · " + Math.ceil(bytes.byteLength / 1024) + " KB");
        row.append(info);
        const pdf = file.mimeType === "application/pdf" && new TextDecoder().decode(bytes.slice(0,5)) === "%PDF-";
        if (pdf) {
          const open = node("a","","PDF öffnen");
          open.href = url(bytes,"application/pdf");
          open.target = "_blank";
          open.rel = "noopener noreferrer";
          row.append(open);
        } else if (raster.test(file.mimeType) || file.mimeType === "text/plain") {
          const open = node("button","","Öffnen");
          let preview;
          open.onclick = () => {
            $("file-name").textContent = name;
            if (raster.test(file.mimeType)) {
              const image = node("img");
              image.src = preview ||= url(bytes,file.mimeType);
              image.alt = name;
              area.replaceChildren(image);
            } else area.replaceChildren(node("pre","",new TextDecoder().decode(bytes.slice(0,500000))));
            area.append(download.cloneNode(true));
            dialog.showModal();
          };
          row.append(open);
        }
        row.append(download);
        if (embedded.has(file)) {
          count++;
          group.append(row);
        } else tray.append(row);
      }
      if (count) {
        group.prepend(node("summary","",count === 1 ? "1 eingebettetes Bild" : count + " eingebettete Bilder"));
        tray.append(group);
      }
    }

    function show(data, useHTML) {
      const list = data.files || [];
      const embedded = new Set();
      if (!data.html?.trim()) {
        files(list,embedded);
        return "Nur Text · Keine HTML-Version verfügbar.";
      }
      const placeholders = [], tools = $("mail-display"), host = $("html-mail");
      const links = new Map(list.filter(f => f.contentId && raster.test(f.mimeType)).map(f => [cid(f.contentId),f]));
      let safe;
      try {
        safe = clean(data.html,(src,alt) => {
          const file = /^cid:/i.test(src) && links.get(cid(src.slice(4)));
          if (file) {
            embedded.add(file);
            return Object.assign(node("img"),{alt,src:url(file.content,file.mimeType)});
          }
          if (/^data:image\/(?:gif|png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(src)) return Object.assign(node("img"),{alt,src});
          if (/^https:\/\//i.test(src)) {
            let address;
            try { address = new URL(src); } catch { return null; }
            if (address.origin === location.origin || address.username || address.password) return null;
            const spot = node("span","",alt || "Bild");
            placeholders.push({src:address.href,alt,spot});
            return spot;
          }
          return null;
        },true);
      } catch (error) {
        files(list,new Set());
        return error.message === "Nachricht zu komplex" ? "Nur Text · HTML-Aufbau zu komplex." : "Nur Text · HTML-Anzeige fehlgeschlagen.";
      }
      files(list,embedded);
      const remote = placeholders.filter(({spot})=>spot.parentNode);
      if (!safe.textContent.trim() && !safe.querySelector("img") && !remote.length) return "Nur Text · HTML ohne sichtbaren Inhalt.";
      const surface = node("div"), root = surface.attachShadow({mode:"open"});
      const style = node("style","",":host{display:block;line-height:1.45;overflow-wrap:anywhere} *{box-sizing:border-box} img,table,div,a{max-width:100%;height:auto} table{font:inherit;color:inherit} pre{white-space:pre-wrap} blockquote{margin:8px;padding-left:9px;border-left:3px solid #ccdbea} a[href]{color:#1069bf} td,th{overflow-wrap:anywhere}");
      root.append(style,safe);
      host.replaceChildren(surface);
      tools.hidden = false;
      const toggle = node("button"), load = node("button","","Externe Bilder laden");
      function display(formatted) {
        host.hidden = !formatted;
        $("body").hidden = formatted;
        toggle.textContent = formatted ? "Nur Text" : "HTML anzeigen";
        load.hidden = !formatted || !remote.length;
      }
      toggle.onclick = () => display(host.hidden);
      load.onclick = () => {
        if (!confirm("Externe Bilder laden? Absender können dadurch erfahren, dass du diese E-Mail geöffnet hast.")) return;
        for (const {src,spot,alt} of remote) {
          if (!spot.isConnected) continue;
          const img = node("img");
          img.alt = alt;
          img.style.cssText = spot.style.cssText;
          img.referrerPolicy = "no-referrer";
          img.src = src;
          spot.replaceWith(img);
        }
        remote.length = 0;
        load.hidden = true;
      };
      tools.replaceChildren(toggle,load);
      display(useHTML);
    }
    return {show,clear};
  }
  return {mount,signature,outgoing,plain};
})();
