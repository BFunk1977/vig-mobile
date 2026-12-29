"use strict";

async function mountMail(source) {
  const $ = id => document.getElementById(id);
  let prefs = VigSettings.defaults;
  let folders = [], folder, messages = [], visible = [], current, filter = "all";
  let request = 0, offset = 0, loading = false, more = false, error = "";
  let draftId, noticeTimer, lastButton, selection = 0;
  let reading, syncing = false, ended = false;
  let clock, calendar, autosave, draftDirty, submitting = false;
  let responseData, reference, serverDraft;
  const content = VigContent.mount(node);
  const search = mountSearch(source, () => folders.filter(row => row.storeId === folder?.storeId), () => folder, render);
  const signatures = VigSignatures.mount(source,node,notice);
  const tools = mountAccount(source,node,notice,() => !!draftDirty || submitting,
    () => folders.filter(row => row.primary && !row.favoriteOnly && ["folder","archive"].includes(row.kind)));

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function icon(id, label) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    use.setAttribute("href", "#" + id);
    if (label) {
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", label);
    } else svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
  }

  function avatar(element, name) {
    const parts = name.split(/\s+/);
    element.textContent = (parts[0][0] + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase();
    element.dataset.tone = String(Array.from(name).reduce((sum, ch) => sum + ch.codePointAt(0), 0) % 6);
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  const store = await VigSettings.storage(source);
  const agenda = source.appointments ? VigCalendar.mount(source, node, notice, store, icon) : null;
  const contacts = source.contacts ? VigContacts.mount(source, node, icon, avatar, () => prefs,
    address => compose("new", undefined, address)) : null;
  const composer = mountEditor(source, node, icon, () => {
    draftDirty = true;
    $("compose-error").hidden = true;
  });
  let changing = false;
  const gestures = mailGestures(node, icon, change, swipes => preferences.saveSwipes(swipes), notice);
  function notice(text, undo, delay = 2800) {
    clearTimeout(noticeTimer);
    $("notice").textContent = text;
    if (undo) {
      const button = node("button", "", "Rückgängig");
      button.onclick = () => {
        $("notice").hidden = true;
        button.disabled = true;
        undo();
      };
      $("notice").append(button);
    }
    $("notice").hidden = false;
    noticeTimer = setTimeout(() => { $("notice").hidden = true; }, undo ? 6500 : delay);
  }

  const sidebar = mountSidebar(store, node, icon, row => {
    $("drawer").close();
    if (row === folder) return;
    filter = "all";
    load(row);
  }, source.favorite ? toggleFavorite : null, source.saveSettings ? order => preferences.saveOrder(order) : null);
  const preferences = VigSettings.mount(source, store, node, icon, applySettings, notice, gestures);

  function applySettings(next) {
    prefs = next;
    clock = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", hour12: prefs.datetime_time_format === "g:i A" });
    calendar = new Intl.DateTimeFormat("de-DE", { dateStyle: prefs.datetime_display_format === "long" ? "full" : "medium" });
    const main = document.querySelector("main");
    main.classList.toggle("compact", prefs.density === "compact");
    main.classList.toggle("highlight-unread", prefs.unread_borders);
    agenda?.configure(prefs, clock, calendar);
    if (folder) {
      renderFolders();
      render();
    }
  }

  function renderFolders() {
    sidebar.render(folders, folder, prefs.hide_favorites, prefs.store_order);
    gestures.configure(folders, folder, prefs.swipes);
  }

  function title() {
    const count = prefs.title_counter && folder.unread > 0 ? "(" + folder.unread + ") " : "";
    return count + folder.name + " · VIG Mobile";
  }

  async function toggleFavorite(row, add) {
    if (changing || ended || !folders.includes(row)) return;
    if (!add && !confirm("„" + row.name + "“ auch am Desktop aus den Favoriten entfernen?")) return;
    changing = true;
    try {
      await source.favorite(row, add);
      await source.checkSession();
      const rows = VigMail.folders(await source.folders(), prefs.folderLanguage);
      await sidebar.prepare(rows);
      if (ended) return;
      const updated = rows.find(r => r.storeId === row.storeId && r.id === row.id);
      if (!updated || !!updated.desktopFavorite !== add) throw Error();
      const selected = rows.find(r => r.id === folder.id && r.storeId === folder.storeId);
      if (!selected) throw Error();
      folders = rows;
      folder = selected;
      renderFolders();
      render();
    } finally { changing = false; }
  }

  async function reloadAfterChange() {
    const version = request;
    if (source.checkSession) await source.checkSession();
    const rows = VigMail.folders(await source.folders(), prefs.folderLanguage);
    await sidebar.prepare(rows);
    if (ended || version !== request || !folder) return;
    const selected = rows.find(row => row.storeId === folder.storeId && row.id === folder.id);
    if (!selected) throw Error();
    const top = $("scroll-list").scrollTop;
    folders = rows;
    await load(selected);
    $("scroll-list").scrollTop = top;
  }

  async function change(mail, action, target, {trashConfirmed = false} = {}) {
    if (ended || changing || !source.change || !messages.includes(mail)) return;
    if (action === "move" && !target) return moveMenu(mail);
    if (target && !VigMail.destinations(folders,folder).includes(target)) return;
    if (target?.kind === "wastebasket" && source.checkSession && !trashConfirmed &&
        !confirm("„" + mail.subject + "“ in den Papierkorb von " + folder.store + " verschieben?")) return;
    const origin = folder;
    const reader = !$("reader").hidden;
    $("mail-menu").close();
    const label = action === "flag" ? (mail.flag ? "Markierung entfernt" : "Markiert") :
      action === "read" ? (mail.unread ? "Gelesen" : "Ungelesen") :
      target.kind === "archive" ? "Archiviert" : target.kind === "wastebasket" ? "Im Papierkorb" : "In " + target.name;
    changing = true;
    try {
      const undo = await source.change(origin, mail, action, target);
      if (ended || folder !== origin) return;
      if (reader && !$("reader").hidden && current === mail) {
        await new Promise(resolve => {
          window.addEventListener("popstate", resolve, {once:true});
          history.back();
        });
      }
      if (ended || !$("reader").hidden || !$("preferences").hidden) return;
      await reloadAfterChange();
      if (ended) return;
      notice(label, !prefs.undo || !undo ? null : async () => {
        if (ended || changing) return;
        changing = true;
        try {
          await undo();
          if (!ended) await reloadAfterChange();
          if (!ended) notice("Rückgängig gemacht");
        } catch {
          if (!ended) notice("Rücknahme nicht bestätigt. Bitte aktualisieren.");
        } finally { changing = false; }
      });
    } catch {
      if (!ended) notice("Änderung nicht bestätigt. Bitte aktualisieren.");
    } finally { changing = false; }
  }

  function option(id, label, handler) {
    const button = node("button");
    button.append(icon(id), label);
    button.onclick = handler;
    $("mail-choices").append(button);
  }

  function moveMenu(mail) {
    const choices = $("mail-choices");
    choices.replaceChildren();
    $("mail-menu-title").textContent = "Verschieben in";
    const path = [];
    const targets = new Set(VigMail.destinations(folders, folder));
    for (const row of folders) {
      if (row.storeId !== folder.storeId || row.favoriteOnly) continue;
      path.length = row.depth;
      path.push(row.name);
      if (targets.has(row)) option("folder", path.join(" / "), () => change(mail, "move", row));
    }
    if (!targets.size) choices.append(node("p", "note", "Kein anderer Mailordner verfügbar."));
    if (!$("mail-menu").open) $("mail-menu").showModal();
  }

  function mailTargets() {
    if (!source.change || !current || current.origin || folder.favoriteOnly || !messages.includes(current)) return null;
    return VigMail.destinations(folders, folder);
  }

  function trashFolder() {
    return mailTargets()?.find(row => row.kind === "wastebasket");
  }

  function mailMenu() {
    const choices = $("mail-choices");
    choices.replaceChildren();
    $("mail-menu-title").textContent = "Nachricht";
    const targets = mailTargets();
    if (targets) {
      const mail = current;
      if (!["sent", "drafts", "outbox"].includes(folder.kind) && mail.flags !== null) {
        option("envelope", mail.unread ? "Als gelesen markieren" : "Als ungelesen markieren", () => change(mail, "read"));
      }
      if (!source.checkSession || /^IPM[.]Note(?:[.]|$)/i.test(mail.messageClass)) {
        option("flag", mail.flag ? "Markierung entfernen" : "Kennzeichnen", () => change(mail, "flag"));
      }
      for (const kind of ["archive","wastebasket"]) {
        const row = targets.find(r => r.kind === kind);
        if (row) option(kind, kind === "archive" ? "Archivieren" : "In den Papierkorb", () => change(mail, "move", row));
      }
      option("folder", "Verschieben …", () => moveMenu(mail));
    } else {
      choices.append(node("p", "note", "Zum Bearbeiten bitte den ursprünglichen Mailordner öffnen."));
    }
    $("mail-menu").showModal();
  }

  function messageButton(mail) {
    const button = node("button", mail.unread ? "row unread" : "row");
    const copy = node("span", "row-copy");
    const line = node("span", "line");
    line.append(node("strong", "", mail.name));
    if (mail.clip) line.append(icon("clip", "Mit Anlagen"));
    if (mail.flag) {
      const flag = icon("flag", "Gekennzeichnet");
      flag.classList.add("marked");
      line.append(flag);
    }
    if (mail.date) line.append(node("time", "", clock.format(mail.date)));
    copy.append(line, node("span", "topic", mail.subject));
    const details = prefs.always_show_search_results_details && $("query").value.trim();
    if (details && mail.addr) copy.append(node("span", "snippet", mail.addr));
    if ((prefs.snippets || details) && mail.preview) copy.append(node("span", "snippet", mail.preview));
    if (mail.origin) copy.append(node("small","result-folder",mail.origin.name));
    if (mail.unread) button.append(node("span", "sr-only", "Ungelesen"));
    button.append(avatar(node("span", "avatar"), mail.name), copy);
    button.onclick = async () => {
      lastButton = button;
      const origin = mail.origin || folder;
      if (source.draft && origin.primary && origin.kind === "drafts" && mail.messageClass === "IPM.Note") {
        if (draftDirty) return compose("new");
        const version = request;
        button.disabled = true;
        try {
          const loaded = await source.draft(origin,mail.id);
          if (!ended && version === request && button.isConnected && !$("mailbox").hidden) compose("draft",loaded);
        } catch { if (!ended) notice("Entwurf konnte nicht sicher geöffnet werden. Bitte in grommunio Web prüfen.",null,5500); }
        finally { button.disabled = false; }
        return;
      }
      if (source.save && folder.kind === "drafts") compose("draft", mail);
      else {
        read(mail);
        push("reader");
      }
    };
    return source.change && !mail.origin ? gestures.wrap(button, mail, folder) : button;
  }

  function render() {
    gestures.close();
    const term = $("query").value.trim();
    const global = search.active;
    const listed = global ? global.matches : search.pendingInput ? [] : messages;
    visible = listed.filter(mail => VigMail.matches(mail,filter,global ? "" : term));
    $("all").setAttribute("aria-pressed", String(filter === "all"));
    $("unread").setAttribute("aria-pressed", String(filter === "unread"));
    $("unread-count").textContent = listed.filter(m => m.unread).length || "";
    const special = filter === "clip" || filter === "flag";
    $("filters").classList.toggle("active", special);
    const filterLabel = { clip: "Anlagen", flag: "Markiert" }[filter] || "Filter";
    $("filters").querySelector("span").textContent = filterLabel;
    $("filters").setAttribute("aria-label", "Filter: " + filterLabel);
    for (const option of document.querySelectorAll("[data-filter]")) {
      option.setAttribute("aria-pressed", String(option.dataset.filter === filter));
    }
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const rows = document.createDocumentFragment();
    let group;
    for (const mail of visible) {
      const day = mail.date?.toDateString();
      const title = !day ? "Ohne Datum" : day === now.toDateString() ? "Heute" :
        day === yesterday.toDateString() ? "Gestern" : calendar.format(mail.date);
      if (group !== title) rows.append(node("h2", "day", title));
      group = title;
      rows.append(messageButton(mail));
    }
    $("messages").replaceChildren(rows);
    $("status").hidden = !error && (visible.length > 0 || (loading && offset > 0));
    $("status").textContent = $("status").hidden ? "" : error || (loading ? "Nachrichten werden geladen …" :
      filter === "all" && !term ? "Dieser Ordner ist leer." : "Keine Treffer in den geladenen E-Mails.");
    if (global || search.pendingInput) {
      $("status").hidden = false;
      $("status").textContent = search.status(visible.length,filter);
      $("more").hidden = !global?.pending.length;
      $("more").disabled = !!global?.loading;
      $("more").textContent = global?.failed ? "Fehlende Treffer erneut laden" : "Weitere Treffer";
      return;
    }
    $("more").hidden = !more;
    $("more").disabled = loading;
    $("more").textContent = loading ? "Lade …" : "Weitere E-Mails laden";
  }

  async function load(row, append = false, firstPage) {
    const version = ++request;
    if (!append) {
      selection++;
      current = null;
      lastButton = null;
      folder = row;
      messages = [];
      more = false;
      offset = 0;
      $("scroll-list").scrollTop = 0;
      $("folder-title").textContent = row.name;
      document.title = title();
      renderFolders();
    }
    loading = true;
    error = "";
    render();
    try {
      const page = await (firstPage || source.messages(row.storeId, row.id, offset, prefs.page_size));
      if (request !== version) return;
      if (!page) throw Error("Posteingang nicht verfügbar.");
      const ids = new Set(messages.map(mail => mail.id));
      const additional = [];
      for (const item of page) {
        const mail = VigMail.message(item, row);
        if (mail.id && ids.has(mail.id)) continue;
        if (mail.id) ids.add(mail.id);
        if (source.save) {
          mail.files = item.props.files;
          mail.localFiles = item.props.localFiles;
          mail.bcc = item.props.display_bcc;
        }
        additional.push(mail);
      }
      messages.push(...additional);
      offset += page.length;
      more = page.length === prefs.page_size && additional.length > 0;
    } catch {
      if (request !== version) return;
      error = "E-Mails konnten nicht geladen werden. Bitte erneut versuchen.";
    }
    loading = false;
    render();
  }

  async function loadBody(mail, large = false) {
    const origin = mail.origin || folder;
    const controller = new AbortController();
    reading = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    $("print-mail").disabled = true;
    $("partial").textContent = "Nachrichtentext wird geladen …";
    try {
      await source.checkSession();
      if (reading !== controller || ended) return;
      const cached = !large && source.cache?.mail(origin,mail,prefs.use_html_email_preview);
      const data = cached?.data ?? await source.readText(origin.storeId, mail, controller.signal, large);
      if (reading !== controller || ended) return;
      $("body").textContent = typeof data === "string" ? data : data.text || "Kein lesbarer Nachrichtentext verfügbar.";
      if (typeof data === "object") {
        let reason = content.show(data,prefs.use_html_email_preview);
        let complete = true;
        if (reason && !cached?.data && prefs.use_html_email_preview && source.readHTML) {
          $("partial").textContent = "HTML-Ansicht wird geprüft …";
          try {
            const html = await source.readHTML(origin,mail,controller.signal,large);
            if (reading !== controller || ended) return;
            if (html.trim() && html !== data.html) {
              content.clear();
              data.html = html;
              reason = content.show(data,true);
            }
          } catch {
            if (reading !== controller || ended) return;
            complete = false;
            reason = "Nur Text · HTML konnte nicht abgerufen werden.";
          }
        }
        if (complete) cached?.save?.(data);
        if (reason) {
          $("mail-display").replaceChildren(node("span","format-note",reason));
          $("mail-display").hidden = false;
        }
        $("print-mail").disabled = !data.text && !$("html-mail").childElementCount;
      } else if (!large && data.includes("zu groß") && mail.size <= 30*1024*1024) {
        const open = node("button","link","Trotzdem laden (bis 30 MB)");
        open.onclick = () => { open.remove(); $("partial").hidden = false; loadBody(mail,true); };
        $("body").append(open);
      }
      $("partial").hidden = true;
      if (source.submitMail && typeof data === "object" && !["sent","drafts","outbox"].includes(origin.kind)) {
        responseData = {...VigMail.replyList(data,source.account), text:data.text, attachments:data.attachments};
        $("actions").hidden = false;
        $("actions").querySelector('[data-action="reply"]').disabled = !responseData.to;
        $("actions").querySelector('[data-action="replyall"]').disabled = !responseData.to || !responseData.cc;
      }
    } catch {
      if (reading === controller) $("partial").textContent = "Nachrichtentext nicht verfügbar. Bitte erneut öffnen.";
    } finally {
      clearTimeout(timeout);
    }
  }

  function stopReading() {
    content.clear();
    reading?.abort();
    reading = null;
    responseData = null;
    if (source.submitMail) $("actions").hidden = true;
    if (source.readText) {
      $("body").textContent = "";
      $("print-mail").disabled = true;
    }
  }

  function read(mail) {
    stopReading();
    current = mail;
    $("back-label").textContent = (mail.origin || folder).name;
    $("subject").textContent = mail.subject;
    $("sender").textContent = mail.sender;
    avatar($("sender-avatar"), mail.sender);
    const recipients = [mail.to && "An: " + mail.to, mail.cc && "Cc: " + mail.cc];
    const date = mail.date && calendar.format(mail.date);
    $("details").textContent = [mail.addr, ...recipients, date].filter(Boolean).join("\n");
    $("received").textContent = mail.date ? clock.format(mail.date) : "";
    const sender = mail.addr && mail.addr !== mail.sender ? mail.sender + " <" + mail.addr + ">" : mail.sender;
    $("print-meta").textContent = ["Von: " + sender, ...recipients,
      date && "Datum: " + date + ", " + $("received").textContent].filter(Boolean).join("\n");
    $("delete-mail").hidden = !trashFolder();
    $("body").textContent = mail.body || mail.preview;
    $("partial").hidden = Boolean(mail.body);
    if (source.readText) {
      $("partial").hidden = false;
      loadBody(mail);
    } else $("print-mail").disabled = !mail.body;
    $("attachments").hidden = !mail.clip;
    $("attachments").replaceChildren(icon("clip"), mail.files?.join("\n") || "Mit Anlagen");
    $("reader").querySelector("article").scrollTop = 0;
    $("reader").querySelector("details").open = false;
  }

  function showCopies(expanded) {
    contacts?.dismiss();
    const control = $("recipient-toggle");
    const count = [$("cc").value,$("bcc").value].flatMap(list => list.split(/[,;]/)).filter(value => value.trim()).length;
    $("extra-recipients").hidden = !expanded;
    $("copy-count").textContent = !expanded && count ? "+" + count : "";
    control.setAttribute("aria-expanded",String(expanded));
    control.setAttribute("aria-label", expanded ? "Cc und Bcc ausblenden" :
      "Cc und Bcc einblenden" + (count ? " · " + count + " weitere Empfänger" : ""));
  }
  $("recipient-toggle").onclick = () => showCopies($("extra-recipients").hidden);

  function compose(action, mail, address = "") {
    if (submitting || ended) return;
    if (source.submitMail && draftDirty) {
      push("editor");
      notice("Deine ungespeicherte E-Mail ist noch geöffnet.");
      return;
    }
    const draft = action === "draft";
    const reply = action === "reply" || action === "replyall";
    draftId = draft ? mail.id : undefined;
    serverDraft = draft && source.draft ? mail : null;
    const signature = !draft && source.signature?.(!!mail);
    let richHTML = "", fallbackText = "";
    if (serverDraft?.html) {
      try {
        const markup = VigContent.outgoing(serverDraft.html,serverDraft.cids);
        richHTML = markup.innerHTML;
        fallbackText = VigContent.plain(markup);
      }
      catch { serverDraft = null; return notice("HTML-Entwurf kann nicht geöffnet werden."); }
    }
    const senders = source.senders || [];
    const select = $("from");
    select.replaceChildren(...senders.map(sender => new Option(sender.address,sender.address)));
    if (serverDraft?.sender) {
      const match = senders.find(s => s.address.toLowerCase() === serverDraft.sender.toLowerCase());
      if (!match) { serverDraft = null; return notice("Der gespeicherte Absender ist nicht mehr verfügbar."); }
      select.value = match.address;
    }
    $("sender-line").hidden = senders.length < 2;
    $("editor-title").textContent = { draft: "Entwurf", reply: "Antworten", replyall: "Allen antworten", forward: "Weiterleiten" }[action] || "Neue E-Mail";
    $("to").value = draft ? mail.to : reply ? responseData?.to ?? mail.addr : address;
    $("cc").value = draft ? mail.cc : action === "replyall" ? responseData?.cc ?? mail.cc : "";
    $("bcc").value = draft ? mail.bcc || "" : "";
    showCopies(!!($("cc").value || $("bcc").value));
    $("compose-error").hidden = true;
    const prefix = prefs.use_english_abbreviations ? (reply ? "Re: " : "Fw: ") : (reply ? "AW: " : "WG: ");
    $("topic").value = !mail ? "" : draft ? mail.subject : prefix + mail.subject;
    draftDirty = !!address || (!!responseData && !!mail);
    $("content").value = !mail ? "" : draft ? mail.body : "\n\nVon: " + mail.sender + "\n" + (responseData?.text ?? mail.body);
    if (serverDraft?.html && !$("content").value) $("content").value = fallbackText;
    if (signature) {
      const quote = $("content").value;
      $("content").value = "\n\n" + signature.text + quote;
      if (signature.html) {
        const after = node("div","",quote);
        richHTML = "<p><br></p><p><br></p>" + signature.html + after.innerHTML.replace(/\n/g,"<br>");
      }
    }
    // A linked reply may cause the server to copy attachments or select the
    // delegated mailbox as sender. Only link plain, personal mail without files.
    reference = mail && !draft && !mail.origin && responseData && folder.primary && !folder.favoriteOnly && !mail.clip && !responseData.attachments
      ? {action,id:mail.id,storeId:folder.storeId} : null;
    if (source.submitMail) {
      $("compose-info").textContent = (signature?.warning ? signature.warning + " · " : "") +
        (serverDraft?.html ? "HTML-Entwurf · Formatierungen können sich ändern · " : "") +
        (senders.length > 1 ? "Versand mit Postfachberechtigung" : "Von " + source.account) +
        (serverDraft?.existing.length ? " · Vorhandene Anlagen bleiben erhalten: " + serverDraft.existing.join(", ") : "") +
        (mail && (mail.clip || responseData?.attachments) ? " · Ohne ursprüngliche Anlagen" : "") +
        " · Entwurf manuell speichern";
    }
    $("editor").querySelector(".scroll").scrollTop = 0;
    push("editor");
    composer.open(prefs, draft ? mail.localFiles : [], richHTML, !!serverDraft);
    const input = $(reply ? "content" : address ? "topic" : "to");
    input.focus();
    input.setSelectionRange(0, 0);
  }

  function clearEditor() {
    composer.clear();
    draftDirty = false;
    reference = serverDraft = null;
    $("from").replaceChildren();
    for (const id of ["to","cc","bcc","topic","content"]) $(id).value = "";
    showCopies(false);
    $("compose-error").hidden = true;
    $("compose-error").textContent = "";
  }

  async function submitMail(send) {
    if (ended || submitting || $("editor").hidden) return;
    const drafts = folders.find(row => row.primary && row.kind === "drafts" && !row.favoriteOnly);
    const error = $("compose-error");
    const warn = msg => { error.textContent = msg; error.hidden = false; };
    if (!drafts) return warn("Dein persönlicher Entwurfsordner ist nicht verfügbar.");
    const message = {to:$("to").value, cc:$("cc").value, bcc:$("bcc").value, reference,
      subject:$("topic").value.trim(), sender:$("from").value, draft:serverDraft,
      requestReceipt:serverDraft ? serverDraft.receipt : prefs.always_request_readreceipt};
    let recipients;
    try {
      recipients = VigMail.recipients(message.to, message.cc, message.bcc);
      Object.assign(message, composer.collect());
    }
    catch (reason) {
      if (message.cc || message.bcc) showCopies(true);
      return warn(reason.message);
    }
    if (serverDraft?.html && !message.html &&
        !confirm("Der ursprüngliche Entwurf enthält HTML. Als reinen Text ohne Formatierungen und eingebettete Bilder fortfahren?")) return;
    if (send && !recipients.length) return warn("Bitte mindestens einen Empfänger eingeben.");
    if (!recipients.length && !message.subject && !message.body.trim() && !message.attachments.length) return warn("Der Entwurf ist leer.");
    const summary = recipients.map(r => ["","An","Cc","Bcc"][r.recipient_type] + " · " + r.email_address);
    for (const name of serverDraft?.existing || []) summary.push("Vorhandene Anlage · " + name);
    for (const {file,cid} of message.attachments) summary.push((cid ? "Im Text · " : "Anlage · ") + file.name);
    if (prefs.attachment_reminder_enable && !message.attachments.length && !serverDraft?.existing.length &&
        /\b(anhang|anbei|anlagen?|angehängt|attached|attachment)\b/i.test(message.subject + " " + message.body)) {
      summary.push("Du erwähnst eine Anlage. Diese E-Mail hat keine Anlagen.");
    }
    if (send && !confirm(["E-Mail über " + message.sender + " senden?", message.subject || "Ohne Betreff",
      ...summary, message.requestReceipt ? "Lesebestätigung wird angefordert." : ""].join("\n"))) return;
    error.hidden = true;
    submitting = true;
    $("editor").inert = true;
    $(send ? "send" : "save").textContent = "…";
    try {
      await source.submitMail(drafts, message, send, composer.report);
      if (ended) return;
      clearEditor();
      const done = () => {
        if (ended) return;
        if (folder?.primary && folder.kind === (send ? "sent" : "drafts") && !$("mailbox").hidden) load(folder);
        notice(send ? "E-Mail an grommunio zum Versand übergeben" : "Entwurf gespeichert");
      };
      if ($("editor").hidden) done();
      else {
        window.addEventListener("popstate", done, {once:true});
        history.back();
      }
    } catch (reason) {
      if (!ended) {
        const explanation = reason.message === "Konflikt" ? "Der Entwurf hat sich geändert. Bitte neu öffnen." :
          reason.message === "Upload" ? "Anlagen nicht bestätigt. Keine E-Mail übergeben. Bitte Dateigröße und Verbindung prüfen." :
          send ? "Versand unklar. Vor erneutem Senden bitte Postausgang und Gesendet prüfen." :
          "Speichern unklar. Bitte zuerst die Entwürfe prüfen.";
        warn(explanation);
        if ($("editor").hidden) notice(explanation, null, 6500);
      }
    } finally {
      composer.report();
      submitting = false;
      $("editor").inert = false;
      $("send").textContent = "Senden";
      $("save").textContent = "Entwurf";
    }
  }

  // Keep the list in place while reading. No mailbox identifiers or text in history.
  function show(view) {
    if (view !== "reader") stopReading();
    clearInterval(autosave);
    if (view === "editor" && prefs.autosave_enable && source.save) {
      autosave = setInterval(() => {
        if (draftDirty) {
          saveDraft();
          notice("Entwurf in der Demo gesichert");
        }
      }, prefs.autosave_time * 1000);
    }
    if (!$("preferences").hidden) preferences.close();
    gestures.close();
    contacts?.dismiss();
    $("switcher").hidden = !agenda || !["mailbox","contacts","calendar"].includes(view);
    $("tab-contacts").setAttribute("aria-current", view === "contacts" ? "page" : "false");
    $("tab-mail").setAttribute("aria-current", view === "mailbox" ? "page" : "false");
    $("tab-calendar").setAttribute("aria-current", view === "calendar" ? "page" : "false");
    for (const id of ["editor", "reader", "mailbox", "contacts", "calendar", "preferences"]) {
      $(id).hidden = id !== (view === "search" ? "mailbox" : view);
    }
    $("list-bar").hidden = view === "search";
    $("search-bar").hidden = view !== "search";
    $("search-controls").hidden = view !== "search" || !source.search;
    if (view === "preferences") {
      document.title = "Einstellungen · VIG Mobile";
      preferences.open();
    } else if (view === "contacts") {
      document.title = "Kontakte · VIG Mobile";
      contacts.open();
    } else if (view === "calendar") {
      document.title = "Kalender · VIG Mobile";
      agenda.load();
    } else if (folder) document.title = title();
    $("compose").hidden = !(source.save || source.submitMail) || view === "search";
    $("notice").hidden = true;
    if (view === "search" && !search.active) { render(); $("query").focus(); }
    if (view === "mailbox" && lastButton?.isConnected) lastButton.focus({ preventScroll: true });
    if (view === "mailbox" && (search.active || $("query").value || !visible.length)) {
      search.reset();
      render();
    }
    if (view === "reader") {
      if (source.readText && !reading) read(current);
      $("reader").querySelector("article").scrollTop = 0;
      $("back-button").focus();
    }
  }

  function push(view) {
    history.pushState({ view, selection }, "");
    show(view);
  }

  function setFilter(value) {
    filter = value;
    $("scroll-list").scrollTop = 0;
    render();
  }

  async function start(initial = false) {
    $("refresh-button").disabled = true;
    try {
      const [stores] = await Promise.all([
        source.folderRows ? [] : source.folders().catch(() => null),
        initial ? preferences.init() : null
      ]);
      if (!stores) throw Error("Ordner nicht verfügbar");
      if (ended) return;
      const rows = source.folderRows || VigMail.folders(stores, prefs.folderLanguage);
      const inbox = source.folderRows ? rows[0] : rows.find(row => row.primary && row.kind === "inbox")
        || rows.find(row => row.kind === "inbox");
      if (!inbox) throw new Error();
      // Start the server request before computing per-folder storage keys.
      const pending = source.messages(inbox.storeId, inbox.id, 0, prefs.page_size).catch(() => null);
      const [,books] = await Promise.all([sidebar.prepare(rows),agenda?.prepare(stores)]);
      if (ended) return;
      agenda?.setFolders(books);
      contacts?.setFolders(stores);
      folders = rows;
      $("switcher").hidden = !agenda;
      $("settings").disabled = false;
      const firstPage = load(inbox, false, pending);
      if (initial && $("search-bar").hidden && !$("drawer").open) {
        if (agenda && prefs.default_context === "calendar") push("calendar");
        if (contacts && prefs.default_context === "contact") push("contacts");
      }
      await firstPage;
    } catch {
      if (ended) return;
      $("settings").disabled = false;
      $("status").textContent = "Posteingang nicht verfügbar. Bitte aktualisieren.";
    } finally {
      $("refresh-button").disabled = false;
    }
  }

  // Reconcile folder counters and the visible page in one step. Never replace
  // the list under a search, a reader, a scrolled user or a newer request.
  function canRefresh() {
    return !loading && !gestures.active && folder && !$("mailbox").hidden && $("search-bar").hidden &&
      !document.querySelector("dialog[open]") && $("scroll-list").scrollTop <= 0 &&
      offset <= prefs.page_size && !document.hidden;
  }

  async function sync(manual = false, sessionChecked = false) {
    if (ended || changing || syncing || loading || $("settings").disabled || document.hidden) return;
    if (manual) source.cache?.clear();
    syncing = true;
    const version = request;
    try {
      if (!sessionChecked) await source.checkSession();
      if (version !== request || ended) return;
      if (!folder) return await start();
      if (!manual && !canRefresh()) return;
      await preferences.refresh();
      if (ended || changing || request !== version) return;
      const stores = await source.folders();
      const rows = VigMail.folders(stores, prefs.folderLanguage);
      const [,books] = await Promise.all([sidebar.prepare(rows),agenda?.prepare(stores)]);
      const active = rows.find(row => row.storeId === folder.storeId && row.id === folder.id)
        || rows.find(row => row.kind === "inbox");
      if (!active) throw new Error("Posteingang nicht verfügbar.");
      if (version !== request || ended) return;
      const page = await source.messages(active.storeId, active.id, 0, prefs.page_size);
      if (version !== request || ended || changing || document.hidden || $("mailbox").hidden ||
          !$("search-bar").hidden || gestures.active || document.querySelector("dialog[open]") || (!manual && !canRefresh())) return;
      const updated = page.map(item => VigMail.message(item, active));
      const arrived = active.kind === "inbox" && active.id === folder.id && active.storeId === folder.storeId &&
        updated.some(mail => mail.unread && mail.id && !messages.some(old => old.id === mail.id));
      agenda?.setFolders(books);
      contacts?.setFolders(stores);
      folders = rows;
      folder = active;
      selection++;
      current = lastButton = null;
      messages = updated;
      offset = page.length;
      more = page.length === prefs.page_size;
      error = "";
      $("folder-title").textContent = active.name;
      document.title = title();
      if (manual) $("scroll-list").scrollTop = 0;
      renderFolders();
      render();
      if (manual) notice("Postfach aktualisiert");
      else if (arrived && prefs.notify) notice("Neue E-Mails im Posteingang", null, prefs.autohide_time * 1000);
    } catch {
      if (!ended && version === request) notice("Aktualisierung fehlgeschlagen");
    } finally {
      syncing = false;
    }
  }

  if (source.checkSession) {
    let lastInput = Date.now();
    const activity = () => { lastInput = Date.now(); };
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    const timer = setInterval(() => {
      source.cache?.prune();
      if (Date.now() - lastInput < 300000 && !document.hidden) sync();
    }, 60000);
    window.addEventListener("vig-session-ended", () => {
      ended = true;
      request++;
      clearInterval(timer);
      agenda?.clear();
      contacts?.clear();
      tools.clear();
      signatures.clear();
      preferences.clear();
      sidebar.clear();
      clearTimeout(noticeTimer);
      $("notice").replaceChildren();
      $("notice").hidden = true;
      clearEditor();
      $("compose-info").textContent = "";
      prefs = VigSettings.defaults;
      gestures.clear();
      $("mail-choices").replaceChildren();
      stopReading();
      folders = messages = visible = [];
      current = folder = lastButton = null;
      $("messages").replaceChildren();
      $("folders").replaceChildren();
      for (const id of ["account", "folder-title", "back-label", "sender", "sender-avatar",
        "subject", "details", "print-meta", "received", "attachments", "status", "unread-count"]) $(id).textContent = "";
      search.reset();
      $("query").value = "";
    });
    window.addEventListener("vig-resumed", () => {
      if (ended || document.hidden) return;
      activity();
      source.cache?.prune();
      if (!$("calendar").hidden) agenda.load();
      else if (!$("contacts").hidden) contacts.open();
      else if (canRefresh()) sync(false, true);
    });
  }

  history.replaceState({ view: "mailbox" }, "");
  window.addEventListener("popstate", event => {
    if (ended) return;
    const view = event.state?.selection === selection && event.state.view;
    const available = view === "preferences" || (view === "contacts" && contacts) || (view === "calendar" && agenda) || view === "search" || (view === "reader" && visible.includes(current)) ||
      (view === "editor" && (source.save || (source.submitMail && draftDirty)));
    show(available ? view : "mailbox");
  });
  for (const dialog of document.querySelectorAll("dialog")) {
    if (dialog.id === "signature-panel") continue;
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.onclick = event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX > rect.right || event.clientX < rect.left || event.clientY < rect.top) dialog.close();
    };
  }
  $("account").textContent = source.account;
  $("settings").onclick = () => {
    $("drawer").close();
    push("preferences");
  };
  $("menu-button").onclick = () => {
    renderFolders();
    $("folders").hidden = false;
    $("calendars").hidden = true;
    $("drawer").showModal();
  };
  for (const view of ["contacts","calendar"]) {
    $("tab-" + view).onclick = () => {
      if (!$(view).hidden) return;
      if (!$("mailbox").hidden) return push(view);
      history.replaceState({view,selection}, "");
      show(view);
    };
  }
  $("tab-mail").onclick = () => { if ($("mailbox").hidden) history.back(); };
  $("mail-options").onclick = mailMenu;
  if (source.submitMail) {
    $("editor").classList.add("online");
    $("compose").hidden = false;
    $("compose").onclick = () => compose("new");
    $("send").hidden = false;
    $("save").textContent = "Entwurf";
    $("save").onclick = () => submitMail(false);
    $("send").onclick = () => submitMail(true);
    $("editor").oninput = () => { draftDirty = true; $("compose-error").hidden = true; };
  }
  $("refresh-button").onclick = () => source.checkSession ? sync(true) : folder ? load(folder) : start();
  $("more").onclick = () => search.active ? search.more() : load(folder, true);
  $("scroll-list").addEventListener("scroll", event => {
    const el = event.currentTarget;
    if (search.active && !search.active.failed && !search.active.loading && prefs.enable_live_scroll &&
        !$("search-bar").hidden && !$("mailbox").hidden && el.scrollTop > 0 &&
        el.scrollHeight - el.scrollTop - el.clientHeight < 120) search.more();
    if (!search.active && !search.pendingInput && prefs.enable_live_scroll && more && !loading && !error && !ended && !$("mailbox").hidden &&
        el.scrollTop > 0 && el.scrollHeight - el.scrollTop - el.clientHeight < 120) load(folder, true);
  }, {passive: true});
  $("find").onclick = () => {
    search.reset();
    filter = "all";
    $("scroll-list").scrollTop = 0;
    push("search");
  };
  $("all").onclick = () => setFilter("all");
  $("unread").onclick = () => setFilter("unread");
  $("filters").onclick = () => $("sheet").showModal();
  for (const option of document.querySelectorAll("[data-filter]")) {
    option.append(icon("check"));
    option.onclick = () => { $("sheet").close(); setFilter(option.dataset.filter); };
  }
  $("delete-mail").onclick = () => {
    const target = trashFolder();
    if (target) change(current, "move", target);
  };
  $("print-mail").onclick = () => {
    if (ended || $("reader").hidden || $("print-mail").disabled) return;
    try { window.print(); }
    catch { notice("Der Druckdialog ist in diesem Browser nicht verfügbar."); }
  };
  for (const id of ["back-button", "end-search", "cancel"]) $(id).onclick = () => history.back();
  if (source.submitMail) $("cancel").onclick = () => {
    if (submitting || (draftDirty && !confirm("Ungespeicherte E-Mail verwerfen?"))) return;
    clearEditor();
    history.back();
  };

  function saveDraft() {
    const localFiles = composer.collect().attachments.map(entry => entry.file);
    draftId = source.save({ id: draftId, store: folder.storeId, to: $("to").value, cc: $("cc").value, bcc:$("bcc").value,
      subject: $("topic").value, body: $("content").value, localFiles });
    draftDirty = false;
  }
  if (source.save || source.submitMail) {
    for (const action of document.querySelectorAll("[data-action]")) {
      action.onclick = () => {
        if (source.save || responseData) compose(action.dataset.action, current);
      };
    }
  }
  if (source.save) {
    $("editor").oninput = () => { draftDirty = true; };
    $("compose").hidden = false;
    $("compose").onclick = () => compose("new");
    $("actions").hidden = false;
    $("save").onclick = () => {
      saveDraft();
      if (folder.kind === "drafts") load(folder);
      window.addEventListener("popstate", () => notice("Entwurf in der Demo gespeichert"), { once: true });
      history.back();
    };
  }
  return start(true);
}
