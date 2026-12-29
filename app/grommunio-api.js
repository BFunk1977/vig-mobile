(function (global) {
  "use strict";

  const apiUrl = "/web/grommunio.php";
  const subsystem = "vigmobile_" + Date.now();
  const maxBytes = 5 * 1024 * 1024;
  const cache = createSessionCache();
  global.addEventListener("pagehide",event => { if (!event.persisted) cache.clear(); });
  let requestNumber = 0;
  let account, calendarFolders = [], fallbackCategories;
  let expired = false, ruleProtocol = false, signatures = null, identities = [], personal;
  global.addEventListener("vig-session-ended", () => {
    cache.clear();
    expired = true;
    ruleProtocol = false;
    signatures = null;
    identities = [];
    personal = null;
    calendarFolders = [];
    fallbackCategories = null;
  });

  function expire(reason) {
    if (!expired) {
      expired = true;
      global.dispatchEvent(new CustomEvent("vig-session-ended",{detail:reason}));
    }
    throw new Error("Sitzung nicht mehr verfügbar.");
  }

  const statusURL = apiUrl + "?service=authenticated";
  async function request(url, options = {}) {
    if (expired && url !== statusURL) throw new Error("Sitzung beendet.");
    const response = await fetch(url, {
      credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
      referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000), ...options
    });
    if (response.status === 401 || (expired && url !== statusURL)) expire();
    if (!response.ok) throw new Error("Server nicht verfügbar.");
    return response;
  }

  async function json(url, options) {
    const response = await request(url, options);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Unerwartete Antwort.");
    }
    return response.json();
  }

  // Only a definitive negative response or a different identity ends a
  // session. Never turn malformed status data into a request for credentials.
  async function status() {
    const session = await json(statusURL, {signal:AbortSignal.timeout(8000)});
    if (session?.authenticated === false) return null;
    if (session?.authenticated !== true || typeof session.username !== "string" ||
        !session.username) throw Error("Sitzungsstatus unvollständig.");
    return session.username;
  }
  async function checkSession() {
    const user = await status();
    if (!user) expire("inactive");
    if (expired || (account && user !== account)) expire();
    account = user;
    return account;
  }

  async function dispatch(moduleName, action, timeout = 20000, signal) {
    const id = moduleName + "_" + ++requestNumber;
    const deadline = AbortSignal.timeout(timeout);
    const payload = await json(apiUrl + "?subsystem=" + subsystem, {
      method: "POST", signal: signal ? AbortSignal.any([signal,deadline]) : deadline,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({grommunio: { [moduleName]: { [id]: action } } })
    });
    const result = payload?.grommunio?.[moduleName]?.[id];
    if (result?.error || payload?.error || payload?.grommunio?.error) throw Error("Aktion abgelehnt.");
    return result;
  }

  async function list(moduleName, params = {}) {
    const result = await dispatch(moduleName, {list:params});
    const items = result?.list?.item;
    if (!Array.isArray(items)) throw new Error("Postfach konnte nicht geladen werden.");
    return items;
  }

  // Read a single EML on demand. Reject large exports even without Content-Length.
  async function readText(storeId, mail, signal, large = false) {
    const limit = large ? 30 * 1024 * 1024 : maxBytes;
    if (mail.messageClass !== "IPM.Note" || ![storeId, mail.id].every(id =>
      typeof id === "string" && /^(?:[a-f0-9]{2})+$/i.test(id))) {
      return "Dieser Nachrichtentyp ist nur in grommunio Web verfügbar.";
    }
    const tooLarge = large ? "Die E-Mail ist zu groß (maximal 30 MB einschließlich Anlagen)." : "Die E-Mail ist für das automatische Laden zu groß (über 5 MB).";
    if (mail.size > limit) return tooLarge;
    const params = new URLSearchParams({load: "download_message", storeid: storeId, entryid: mail.id});
    const response = await request("/web/index.php?" + params, { signal });
    const type = response.headers.get("content-type")?.split(";")[0];
    if (!["application/octet-stream", "message/rfc822"].includes(type)) {
      await response.body?.cancel();
      throw new Error("Kein E-Mail-Export.");
    }
    const reader = response.body.getReader();
    const length = Number(response.headers.get("content-length"));
    if (length > limit) {
      await reader.cancel();
      return tooLarge;
    }
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
    if (!size) throw new Error("Leere E-Mail.");
    const bytes = await new Blob(chunks).arrayBuffer();
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const worker = new Worker(VigSite.assets + (typeof VIG_WORKER === "undefined" ? "eml-worker.js" : VIG_WORKER));
      function finish(data) {
        worker.terminate();
        signal.removeEventListener("abort", cancel);
        if (typeof data?.text === "string") resolve(data);
        else reject(new Error("E-Mail konnte nicht gelesen werden."));
      }
      const cancel = () => finish(null);
      signal.addEventListener("abort", cancel, { once: true });
      worker.onmessage = event => finish(event.data);
      worker.onerror = cancel;
      worker.postMessage(bytes, [bytes]);
    });
  }

  // Grommunio can expose a body via MAPI even when its EML export has
  // no usable HTML. Never open meeting requests or supply message_action:
  // ItemModule::open tests for the presence of mark_read, even if false.
  async function readHTML(folder, mail, signal, large) {
    if (mail.messageClass !== "IPM.Note" || (mail.flags & 8) ||
        ["drafts","outbox"].includes(folder.kind)) return "";
    const open = {store_entryid:folder.storeId,parent_entryid:folder.id,entryid:mail.id};
    verifyIds(...Object.values(open));
    signal.throwIfAborted();
    await checkSession();
    signal.throwIfAborted();
    const result = await dispatch("createmailitemmodule",{open},6000,signal);
    const row = result?.item?.item || result?.item, p = row?.props;
    if (!p || p.message_class !== "IPM.Note" || p.smime || !(row.entryid || p.entryid) ||
        Object.entries(open).some(([key,id]) => [row[key],p[key]].some(value =>
          value != null && value.toLowerCase() !== id.toLowerCase()))) throw Error("Falsche Nachricht");
    if (!p.isHTML || typeof p.html_body !== "string") return "";
    if (new Blob([p.html_body]).size > (large ? 30 * 1024 * 1024 : maxBytes)) throw Error("HTML zu groß");
    return p.html_body;
  }

  function verifyIds(...ids) {
    if (ids.some(id => typeof id !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(id))) {
      throw Error("Ungültige Kennung");
    }
  }

  async function beforeWrite() {
    cache.clear();
    if (!account || expired || document.hidden) throw Error("Sitzung nicht verfügbar");
    await checkSession();
    if (expired || document.hidden) throw Error("Sitzung nicht verfügbar");
  }
  async function write(moduleName, action) {
    await beforeWrite();
    return dispatch(moduleName, action);
  }

  // Match IPMAttachmentProxy and UploadAttachment::processFiles. A fresh
  // dialog per attempt prevents a failed upload from leaking into a retry.
  async function upload(store, selected) {
    await beforeWrite();
    const dialog_attachments = crypto.randomUUID().replaceAll("-","");
    const moduleid = "attachments_" + ++requestNumber;
    const params = new URLSearchParams({load:"upload_attachment", module:"attachments",
      moduleid, store, dialog_attachments, ignore_extract_attachid:"true"});
    const body = new FormData();
    for (const {file} of selected) body.append("attachments[]",file,file.name);
    // This PHP endpoint returns JSON even on installations using text/html.
    const response = await request("/web/index.php?" + params, {
      method:"POST",body,signal:AbortSignal.timeout(120000)
    });
    const result = await response.json();
    const rows = result?.grommunio?.attachments?.[moduleid]?.update?.item;
    if (result?.success !== true || !Array.isArray(rows) || rows.length !== selected.length) throw Error();
    const seen = new Set(), add = [];
    for (const [i,{file,cid}] of selected.entries()) {
      const {name,size,tmpname} = rows[i]?.props || {};
      if (file.name !== name || file.size !== size || typeof tmpname !== "string" ||
          !tmpname || seen.has(tmpname)) throw Error();
      seen.add(tmpname);
      if (cid) add.push({inline:true,attach_num:-1,tmpname,cid});
    }
    return {dialog_attachments,add};
  }

  async function settings() {
    const result = await dispatch("settingsmodule", {retrieveAll:{}}, 6000);
    const tree = result?.retrieveAll;
    const profile = VigSettings.project(tree);
    const options = (tree?.grommunio || tree?.zarafa)?.v1;
    const raw = options?.contexts?.mail?.signatures;
    ruleProtocol = !expired && options?.plugins?.vigrules?.protocol === 1;
    if (!expired) {
      signatures = raw;
      const fallback = (tree?.grommunio || tree?.zarafa)?.main?.categories ?? options?.main?.categories;
      fallbackCategories = Array.isArray(fallback) ? fallback : null;
    }
    return profile;
  }

  async function getSignatures() {
    await checkSession();
    await settings();
    return VigSignatures.profile(signatures);
  }

  async function saveSignatures(previous,next) {
    const current = await getSignatures();
    if (!VigSignatures.same(current,previous)) throw Error("Konflikt");
    const action = VigSignatures.patch(current,next);
    if (!Object.keys(action).length) return current;
    const result = await write("settingsmodule",action);
    if (!result?.success) throw Error("Speicherung nicht bestätigt");
    const confirmed = await getSignatures();
    if (!VigSignatures.same(confirmed,next)) throw Error("Speicherung nicht bestätigt");
    return confirmed;
  }

  async function saveSettings(previous, next) {
    // Recheck the edited fields, preserve concurrent changes to all other paths.
    await checkSession();
    const latest = await settings();
    const setting = VigSettings.patch(previous, next, latest);
    if (!setting.length) return latest;
    const result = await write("settingsmodule", {set:{setting}});
    if (!result?.success) throw Error("Speichern nicht bestätigt");
    const confirmed = await settings();
    if (VigSettings.patch(previous, next, confirmed).length) throw Error("Speichern nicht bestätigt");
    return confirmed;
  }

  async function favorite(row, add) {
    if (row.favoriteOnly || add === !!row.desktopFavorite) throw Error("Keine Ordnerverknüpfung");
    // grommunio routes removal of a link through delete/removefavorites.
    // Always address the virtual common views parent, never a physical parent.
    const parent = add ? row.parent : row.favoritesRoot;
    verifyIds(row.storeId, parent, row.id);
    const ids = {store_entryid:row.storeId, parent_entryid:parent, entryid:row.id};
    if (add) {
      await write("hierarchymodule", {save:{...ids, message_action:{action_type:"addtofavorites"}}});
    } else {
      await write("hierarchymodule", {delete:{...ids, message_action:{action_type:"removefavorites", isSearchFolder:false}}});
    }
    // Removal has no success payload. The caller verifies the refreshed tree.
  }

  async function dispatchMove({itemmodule}) {
    const {save} = itemmodule.move;
    verifyIds(save.store_entryid, save.entryid, save.parent_entryid, save.message_action.destination_parent_entryid);
    const move = await write("createmailitemmodule", {save});
    return {itemmodule:{move}};
  }

  async function change(folder, mail, action, target) {
    verifyIds(folder.storeId, folder.id, mail.id);
    if (folder.favoriteOnly) throw Error("Bitte den Originalordner öffnen");
    if (action === "move") {
      if (!target || !VigMail.destinations([target], folder).length) throw Error("Kein gültiges Ziel");
      return moveMail(dispatchMove, folder.storeId, folder.id, target.id, mail.id);
    }
    const ids = {store_entryid:folder.storeId, parent_entryid:folder.id, entryid:mail.id};
    const save = async props => {
      const result = await write("createmailitemmodule", {save:{...ids, props, message_action:{send_read_receipt:false}}});
      if (!result?.success) throw Error("Nicht bestätigt");
    };
    if (action === "read" && Number.isInteger(mail.flags) && !["drafts","sent","outbox"].includes(folder.kind)) {
      await save({message_flags:mail.flags ^ 1});
      // Never restore a pending receipt after an explicit status change.
      if (mail.flags & 0x100) return null;
      return () => save({message_flags:mail.flags});
    }
    if (action === "flag" && /^IPM[.]Note(?:[.]|$)/i.test(mail.messageClass)) {
      await save({flag_status:mail.flag ? 0 : 2, flag_icon:mail.flag ? 0 : 6});
      return () => save({flag_status:mail.flagStatus, flag_icon:mail.flagIcon});
    }
    throw Error("Unbekannte Aktion");
  }

  async function calendarFolder(calendar,refresh) {
    const match = rows=>rows.find(book=>book.storeId === calendar.storeId && book.id === calendar.id);
    let known = match(calendarFolders);
    if (!known || expired) throw Error("Kalender nicht mehr verfügbar");
    if (refresh && !known.primary) {
      await checkSession();
      const fresh = match(VigCalendar.folders(await list("hierarchymodule")));
      if (expired || !fresh || fresh.shared !== known.shared || fresh.publicStore !== known.publicStore ||
          fresh.canonical !== known.canonical || fresh.trash !== known.trash) throw Error("Kalenderfreigabe geändert");
      known = fresh;
    }
    return known;
  }
  const operations = mobileOperations({dispatch,list,write,verifyIds,checkSession,calendarFolder,
    ruleSupport:() => ruleProtocol, ownStore:() => personal, move:(...args) => moveMail(dispatchMove,...args)});
  global.VigGrommunio = {
    ...operations,
    get senders() { return identities.slice(); },
    signature(reply) { return VigContent.signature(signatures,reply,identities[0]); },
    async logout() {
      await beforeWrite();
      await request(apiUrl + "?service=logout",{method:"POST"});
      if ((await json(statusURL))?.authenticated !== false) throw Error("Abmeldung nicht bestätigt");
      global.dispatchEvent(new CustomEvent("vig-session-ended",{detail:"logout"}));
    },
    get account() { return account; },
    checkSession,
    async openSession() {
      const user = await status();
      if (!user) return false;
      const reload = expired || !!(account && account !== user);
      if (!reload) account = user;
      // Re-login may require a fresh document. Keep the old mailbox isolated.
      return {username:user, reload};
    },
    settings, saveSettings, getSignatures, saveSignatures, favorite, change,
    async submitMail(drafts, message, send, report) {
      if (!drafts.primary || drafts.kind !== "drafts" || drafts.favoriteOnly || typeof send !== "boolean") {
        throw Error("Kein persönlicher Entwurfsordner");
      }
      verifyIds(drafts.storeId, drafts.id);
      const {to, cc, bcc, subject, body, requestReceipt} = message;
      const add = VigMail.recipients(to, cc, bcc);
      if ((send && !add.length) || /[\r\n]/.test(subject)) throw Error("Ungültige Nachricht");
      const message_action = {send};
      if (message.reference) {
        const {action, id, storeId} = message.reference;
        if (!["reply","replyall","forward"].includes(action) || storeId !== drafts.storeId) throw Error("Ungültige Quelle");
        verifyIds(id);
        Object.assign(message_action, {action_type:action, source_entryid:id, source_store_entryid:storeId});
      }
      const save = {
        store_entryid:drafts.storeId, parent_entryid:drafts.id,
        props:{message_class:"IPM.Note", subject, body, isHTML:typeof message.html === "string",
          read_receipt_requested:!!requestReceipt},
        recipients:{add}, message_action
      };
      if (save.props.isHTML) save.props.html_body = message.html;
      const sender = identities.find(row => row.address === message.sender);
      if (!sender || personal?.store !== drafts.storeId) throw Error("Absender nicht verfügbar");
      if (!sender.primary) {
        verifyIds(sender.entryid);
        Object.assign(save.props,{sent_representing_name:sender.name,sent_representing_email_address:sender.address,
          sent_representing_address_type:"SMTP",sent_representing_smtp_address:sender.address,
          sent_representing_entryid:sender.entryid});
      } else if (message.draft?.sender) {
        Object.assign(save.props,{sent_representing_entryid:"",sent_representing_email_address:"",
          sent_representing_smtp_address:"",sent_representing_address_type:"",sent_representing_name:""});
      }
      if (message.attachments.length) {
        report("Anlagen werden hochgeladen …");
        try { save.attachments = await upload(drafts.storeId,message.attachments); }
        catch { throw Error("Upload"); }
      }
      if (message.draft) {
        const original = message.draft;
        const latest = await operations.draft(drafts,original.id);
        if (JSON.stringify(original) !== JSON.stringify(latest)) throw Error("Konflikt");
        save.entryid = latest.id;
        const same = (a,b) => a.recipient_type === b.recipient_type && a.email_address.toLowerCase() === b.email_address.toLowerCase();
        save.recipients = {remove:latest.recipients.filter(r => !add.some(a => same(a,r))),
          add:add.filter(a => !latest.recipients.some(r => same(a,r)))};
      }
      report(send ? "E-Mail wird übergeben …" : "Entwurf wird gespeichert …");
      const result = await write("createmailitemmodule", {save});
      if (!result?.success) throw Error("Nicht bestätigt");
    },
    async categories(calendar) {
      const store_entryid = calendar.storeId;
      verifyIds(store_entryid);
      const read = async args => {
        const response = await dispatch("categorylistmodule",{list:args},6000);
        const data = response?.list;
        return !data?.error && Array.isArray(data?.categories) ? data : null;
      };
      // Use the canonical mailbox ID reported by the server for this request.
      // An explicitly empty list is intentional. Never seed or migrate on read.
      const data = await read({store_entryid}).catch(()=>null);
      if (data && data.exists !== false) {
        const id = data.store_entryid?.toLowerCase();
        if (id === store_entryid.toLowerCase() || (id && id === calendar.canonical?.toLowerCase())) return data.categories;
        if (typeof data.exists !== "boolean") return null;
        verifyIds(data.store_entryid);
        if (calendar.shared || calendar.publicStore) return data.categories;
        if (!calendar.primary || personal?.store !== store_entryid) return null;
        const own = await read({});
        if (own?.store_entryid?.toLowerCase() !== id) return null;
        return data.categories;
      }
      if (expired) return null;
      if (fallbackCategories) return fallbackCategories;
      if (!calendar.primary && personal?.store) {
        // With no readable master list the desktop falls back to the user's
        // palette. This lookup is for display only, never for category writes.
        const own = await read({store_entryid:personal.store});
        if (own && own.exists !== false && own.store_entryid?.toLowerCase() === personal.store.toLowerCase()) {
          return own.categories;
        }
      }
      return null;
    },
    async contacts(book, start, limit, query = "", prefix = false) {
      verifyIds(book.storeId, book.id);
      await checkSession();
      const restriction = {start, limit};
      if (query) {
        // Same RES_OR and dataResContent format as the desktop. Restrict a
        // normal table read. No temporary search folder is created.
        const fields = ["display_name","given_name","surname","fileas","company_name",
          "email_address_1","email_address_2","email_address_3"];
        if (!prefix) fields.push("title","department_name","cellular_telephone_number",
          "home_telephone_number","business_telephone_number","primary_telephone_number");
        const RES_OR = 1, RES_CONTENT = 3, VALUE = 0, FUZZYLEVEL = 2, ULPROPTAG = 6;
        const FL_IGNORECASE = 0x10000, FL_PREFIX = 2, FL_SUBSTRING = 1;
        restriction.filter = [RES_OR, fields.map(key => [RES_CONTENT, {
          [VALUE]:{[key]:query}, [FUZZYLEVEL]:FL_IGNORECASE | (prefix ? FL_PREFIX : FL_SUBSTRING), [ULPROPTAG]:key
        }])];
      }
      const {list: page} = await dispatch("contactlistmodule", {list:{
        store_entryid: book.storeId, entryid: book.id, restriction,
        sort: [{field:"fileas",direction:"ASC"}]
      }});
      if (!Array.isArray(page?.item) || page.error) throw Error("Kontaktordner nicht verfügbar");
      return {items:page.item, total:Number(page.page?.totalrowcount)};
    },
    async directory(searchstring) {
      if (searchstring.trim().length < 3) return [];
      await checkSession();
      const {list: page} = await dispatch("addressbooklistmodule", {list:{
        subActionType:"globaladdressbook", folderType:"gab",
        restriction:{searchstring, hide_companies:true}
      }}, 8000);
      if (page?.error?.code === "listexceederror") return null;
      if (!Array.isArray(page?.item) || page.error) throw Error("Verzeichnis nicht verfügbar");
      return page.item;
    },
    async suggestions(query, directory) {
      await checkSession();
      const {list: page} = await dispatch("suggestemailaddressmodule", {list:{query, directory}}, 6000);
      return Array.isArray(page?.results) ? page.results : [];
    },
    async appointments(calendar, start, end) {
      await checkSession();
      return list("appointmentlistmodule", {
        store_entryid: calendar.storeId, entryid: calendar.id,
        timezone_iana: Intl.DateTimeFormat().resolvedOptions().timeZone || "Etc/UTC",
        restriction: { startdate: Math.floor(+start / 1000), duedate: Math.floor(+end / 1000) }
      });
    },
    readText, readHTML, cache,
    async folders() {
      const stores = await list("hierarchymodule");
      if (expired) throw Error();
      calendarFolders = VigCalendar.folders(stores);
      const main = stores.find(row => row.props?.mdb_provider === "5494a1c0297f101ba58708002b2a2517");
      personal = main && {store:main.store_entryid,trash:main.props.default_folder_wastebasket};
      identities = [{address:main?.props.user_name || account,name:main?.props.mailbox_owner_name,primary:true}];
      for (const {props:p} of stores) {
        if (p?.mdb_provider !== "9eb4770074e411ce8c5e00aa004254e2" ||
            !VigMail.singleAddress(p.user_name) || !p.mailbox_owner_entryid) continue;
        identities.push({address:p.user_name,name:p.mailbox_owner_name || p.user_name,entryid:p.mailbox_owner_entryid});
      }
      return stores;
    },
    messages(storeEntryId, folderEntryId, start = 0, limit = 30) {
      return list("maillistmodule", {
        store_entryid: storeEntryId, entryid: folderEntryId,
        restriction: { start, limit },
      });
    }
  };
})(window);
