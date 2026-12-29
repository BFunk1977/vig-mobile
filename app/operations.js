"use strict";

function mobileOperations({dispatch, list, write, verifyIds, checkSession, move, ruleSupport, ownStore, calendarFolder}) {
  const personal = folder => {
    verifyIds(folder.storeId,folder.id);
    if (!folder.primary || folder.storeId !== ownStore()?.store || folder.favoriteOnly) throw Error("Kein persönlicher Ordner");
    return {store_entryid:folder.storeId,parent_entryid:folder.id};
  };
  function target(module,folder) {
    if (module !== "appointmentitemmodule" || folder.primary) return personal(folder);
    verifyIds(folder.storeId,folder.id);
    if ((!folder.shared && !folder.publicStore) || folder.favoriteOnly || folder.storeId === ownStore()?.store) {
      throw Error("Unbekannter Kalender");
    }
    return {store_entryid:folder.storeId,parent_entryid:folder.id};
  }
  async function open(module, folder, id, type) {
    verifyIds(id);
    const ids = {...target(module,folder),entryid:id};
    await checkSession();
    if (module === "appointmentitemmodule") ids.timezone_iana = Intl.DateTimeFormat().resolvedOptions().timeZone || "Etc/UTC";
    const result = await dispatch(module,{open:ids});
    const row = result?.item?.item || result?.item;
    const p = row?.props;
    if (!p || (row.entryid || p.entryid) !== id || p.message_class !== type ||
        (p.parent_entryid && p.parent_entryid !== folder.id) ||
        (row.parent_entryid && row.parent_entryid !== folder.id) ||
        (p.store_entryid && p.store_entryid !== folder.storeId &&
          !(module === "appointmentitemmodule" && p.store_entryid === folder.canonical))) throw Error("Bitte den Ordner neu laden.");
    if (module === "appointmentitemmodule") {
      if ((row.store_entryid && row.store_entryid !== folder.storeId && row.store_entryid !== folder.canonical) ||
          (!folder.primary && !(row.parent_entryid || p.parent_entryid))) throw Error("Kalenderzuordnung fehlt");
    }
    return row;
  }
  async function saveItem(module, folder, item, props) {
    const save = target(module,folder);
    if (item?.id) {
      const current = await open(module, folder, item.id, item.type);
      if (!item.modified || current.props.last_modification_time !== item.modified ||
          JSON.stringify(current.props) !== JSON.stringify(item.props)) {
        throw Error("Der Eintrag hat sich geändert. Bitte neu öffnen.");
      }
      if (module === "appointmentitemmodule" && !VigCalendar.permits(folder,props ? "edit" : "delete",current.props)) {
        throw Error("Keine Berechtigung für diesen Termin.");
      }
      save.entryid = item.id;
      // Use an explicit move. ItemModule.delete can delete in place on failure.
      if (!props) {
        const trash = folder.primary ? ownStore()?.trash : folder.trash;
        verifyIds(trash);
        return move(folder.storeId,folder.id,trash,item.id);
      }
    } else if (!props) throw Error("Eintrag fehlt");
    save.props = props;
    if (module === "appointmentitemmodule") {
      save.timezone_iana = Intl.DateTimeFormat().resolvedOptions().timeZone || "Etc/UTC";
      save.message_action = {send:false};
    }
    const result = await write(module,{save});
    const updated = result?.update?.item;
    if (!updated || !(updated.entryid || updated.props?.entryid)) throw Error("Speicherung nicht bestätigt");
  }
  async function contact(book,id) {
    const type = "IPM.Contact";
    const {props:p} = await open("contactitemmodule",book,id,type);
    return {id,type,modified:p.last_modification_time,props:p};
  }
  async function saveContact(book, item, values) {
    if (!values) return saveItem("contactitemmodule",book,item,null);
    const previous = item?.props || {};
    const props = {message_class:"IPM.Contact"};
    for (const key of ["display_name","given_name","surname","company_name","department_name","title",
      "business_telephone_number","cellular_telephone_number","home_telephone_number"]) {
      if ((previous[key] || "") !== values[key]) props[key] = values[key];
    }
    if (props.display_name) {
      props.subject = props.display_name;
      if (!previous.fileas || previous.fileas === previous.display_name) props.fileas = props.display_name;
    }
    // ContactItemModule clears missing fax metadata even for a partial save.
    const indexes = [];
    for (let i=1;i<=3;i++) {
      const key = "email_address_" + i, email = values[key];
      if (email) indexes.push(i-1);
      if (email !== (previous[key] || "")) {
        if (email && !VigMail.singleAddress(email)) throw Error("Ungültige Adresse");
        props[key] = email;
        if (email) {
          props["email_address_type_"+i] = "SMTP";
          props["email_address_display_name_"+i] = values.display_name + " (" + email + ")";
          props["email_address_display_name_email_"+i] = email;
        }
      }
      const fax = "fax_" + i + "_";
      if (previous[fax+"email_address"]) {
        for (const field of ["email_address","address_type","original_display_name"]) {
          if (!previous[fax+field]) throw Error("Unvollständige Faxdaten. Bitte in grommunio Web bearbeiten.");
          props[fax+field] = previous[fax+field];
        }
        indexes.push([0,5,3,4][i]);
      }
    }
    props.address_book_long = indexes.reduce((mask,index) => mask | (1 << index),0);
    if (indexes.length) props.address_book_mv = indexes.sort();
    return saveItem("contactitemmodule",book,item,props);
  }
  async function resolveCalendar(calendar, refresh) {
    if (calendarFolder) return calendarFolder(calendar,refresh);
    personal(calendar);
    return calendar;
  }
  async function appointment(calendar,id) {
    calendar = await resolveCalendar(calendar,false);
    const type = "IPM.Appointment";
    const {props:p} = await open("appointmentitemmodule",calendar,id,type);
    if (p.recurring || p.meeting || p.basedate || p.is_exception) throw Error("Besprechungen und Serien bitte in grommunio Web bearbeiten.");
    return {id,type,storeId:calendar.storeId,folderId:calendar.id,modified:p.last_modification_time,props:p};
  }
  async function saveEvent(id, values, calendar, item) {
    calendar = await resolveCalendar(calendar,true);
    if (id ? (!item || item.id !== id || item.storeId !== calendar.storeId || item.folderId !== calendar.id ||
        item.type !== "IPM.Appointment" || item.props.recurring || item.props.meeting) : item || !values) throw Error("Unbekannter Termin");
    if (!VigCalendar.permits(calendar,!item ? "create" : values ? "edit" : "delete",item?.props)) {
      throw Error("Keine Berechtigung für diesen Termin.");
    }
    if (!values) return saveItem("appointmentitemmodule",calendar,item,null);
    const {startdate,duedate,subject,location,reminder,alldayevent} = values;
    if (!subject.trim() || !(duedate > startdate)) throw Error("Ungültiger Zeitraum");
    const props = {message_class:"IPM.Appointment",subject,location,startdate,duedate,alldayevent,
      commonstart:startdate,commonend:duedate,duration:Math.round((duedate-startdate)/60),
      reminder:reminder !== null,reminder_minutes:reminder ?? 0,reminder_time:startdate,
      flagdueby:startdate - (reminder || 0)*60};
    if (!item) Object.assign(props,{busystatus:2,recurring:false,meeting:0});
    if (values.body !== undefined) props.body = values.body;
    if (values.categories !== undefined) props.categories = values.categories;
    return saveItem("appointmentitemmodule",calendar,item,props);
  }

  async function draft(folder,id) {
    if (folder.kind !== "drafts") throw Error("Kein Entwurfsordner");
    const row = await open("createmailitemmodule",folder,id,"IPM.Note");
    const p = row.props;
    if (!(p.message_flags & 8) || !p.last_modification_time || p.smime) throw Error("Dieser Entwurf kann mobil nicht sicher bearbeitet werden.");
    const recipients = (row.recipients?.item || []).map(raw => {
      const r = raw.props;
      const email = r?.smtp_address || r?.email_address;
      if (!Number.isInteger(r?.rowid) || ![1,2,3].includes(r.recipient_type) || !VigMail.singleAddress(email)) {
        throw Error("Dieser Entwurf enthält nicht aufgelöste Empfänger.");
      }
      return {rowid:r.rowid,recipient_type:r.recipient_type,object_type:r.object_type || 6,
        entryid:"",display_name:email,email_address:email,smtp_address:email,address_type:"SMTP"};
    });
    const field = type => recipients.filter(r => r.recipient_type === type).map(r => r.email_address).join("; ");
    if ([p.display_to,p.display_cc,p.display_bcc].some((str,i) => str && !field(i+1))) throw Error("Unvollständige Empfänger");
    const existing = (row.attachments?.item || []).map(a => a.props?.name || a.props?.filename || "Anlage");
    if (p.hasattach && !existing.length) throw Error("Anlagen konnten nicht geladen werden.");
    const html = p.isHTML && p.html_body || "";
    const cids = (row.attachments?.item || []).map(a => a.props?.cid).filter(Boolean).map(c => c.replace(/^<|>$/g,""));
    if ((p.isHTML && !html) || (!html && cids.length)) throw Error("HTML-Entwurf unvollständig");
    return {id,cids,modified:p.last_modification_time, subject:p.subject || "", body:p.body || "", html,
      sender:p.sent_representing_smtp_address || p.sent_representing_email_address || "",
      to:field(1),cc:field(2),bcc:field(3),recipients,existing,receipt:!!p.read_receipt_requested};
  }

  // AdvancedSearchListModule is also used by the desktop. Each search owns a
  // fresh, temporary server folder. Never pass an existing favorite as its ID.
  const searchModule = "advancedsearchlistmodule";
  async function beginSearch(scope,query,folders,signal,progress) {
    const store_entryid = scope.storeId, entryid = scope.id;
    verifyIds(store_entryid,entryid);
    const params = {store_entryid,entryid,sort:query.sort,subfolders:scope.recursive,
      use_searchfolder:true,forceCreateSearchFolder:true,restriction:{start:0,search:query.restriction}};
    const first = await write(searchModule,{search:params});
    let meta = first?.search?.search_meta;
    const search_folder_entryid = meta?.searchfolder_entryid;
    verifyIds(search_folder_entryid);
    const same = info => info?.search_store_entryid === store_entryid && info.searchfolder_entryid === search_folder_entryid;
    if (!same(meta) || meta.error || [store_entryid,entryid,...folders.flatMap(f => [f.id,f.subtree,f.favoritesRoot])]
        .some(id => id?.toLowerCase() === search_folder_entryid.toLowerCase())) throw Error("Suchordner nicht verfügbar");
    const handle = {store_entryid,search_folder_entryid};
    let stopped = false;
    async function close() {
      if (stopped) return;
      stopped = true;
      // stopSearch uses entryid first, so only supply the new search ID here.
      try { await write(searchModule,{stopsearch:handle}); }
      catch { /* The original service expires stale temporary searches. */ }
    }
    const session = {id:search_folder_entryid,close};
    try {
      const deadline = Date.now() + 120000;
      let page = first.search.page;
      for (;;) {
        signal.throwIfAborted();
        if (!same(meta) || meta.error || meta.searchstate == null || !Number.isInteger(Number(meta.searchstate))) {
          throw Error("Suchstatus fehlt");
        }
        const state = Number(meta.searchstate);
        if (!(state & 2)) {
          if (!state || (state & 0x2000)) throw Error("Suche unvollständig");
          return session;
        }
        if (Date.now() > deadline) throw Error("Suche dauert zu lange");
        progress(Number(page?.totalrowcount) || Number(meta.results) || 0);
        await new Promise(resolve => setTimeout(resolve,600));
        signal.throwIfAborted();
        const response = await dispatch(searchModule,{updatesearch:handle});
        meta = response?.updatesearch?.search_meta;
        page = response?.updatesearch?.page;
      }
    } catch (error) {
      await close();
      throw error;
    }
  }

  async function search(folder, query, start, limit, session) {
    verifyIds(folder.storeId,folder.id);
    const params = {store_entryid:folder.storeId,entryid:folder.id,sort:query.sort,restriction:{start,limit}};
    // Re-read the final sorted table from offset zero. updatesearch returns
    // deltas of the first page, which are neither ordered nor a full result.
    if (session) params.search_folder_entryid = session.id;
    else params.restriction.search = query.restriction;
    const {list:page} = await dispatch(searchModule,{list:params},45000);
    if (!Array.isArray(page?.item) || page.error || (page.page?.start != null && Number(page.page.start) !== start)) {
      throw Error("Suche nicht verfügbar");
    }
    const total = page.page?.totalrowcount;
    // The delegate privacy filter runs AFTER fetching a page. Consume the
    // reported range even if some or all of its items were filtered out.
    return {items:page.item,total:total == null ? NaN : Number(total),span:Number(page.page?.rowcount)};
  }
  async function absence() {
    await checkSession();
    const rows = await list("outofofficesettingsmodule");
    const data = rows.find(row => row.props?.store_entryid === ownStore()?.store)?.props;
    if (!data) throw Error("Abwesenheit nicht verfügbar");
    return data;
  }
  async function saveAbsence(before,props) {
    if (JSON.stringify(await absence()) !== JSON.stringify(before)) throw Error("Einstellungen wurden zwischenzeitlich geändert.");
    const {store_entryid,entryid} = before;
    verifyIds(store_entryid,entryid);
    const result = await write("outofofficesettingsmodule",{save:{store_entryid,entryid,props}});
    if (!result?.success) throw Error("Abwesenheit nicht bestätigt");
  }
  function ruleView(data) {
    if (!Array.isArray(data?.item) || !/^[a-f0-9]{64}$/.test(data.revision)) throw Error("Keine Regelversion");
    return {items:data.item,revision:data.revision};
  }
  async function saveRule(revision,change) {
    if (!ruleSupport() || !revision) throw Error("Erweiterung nicht verfügbar");
    const store_entryid = ownStore()?.store;
    verifyIds(store_entryid);
    const result = await write("vigrulesmodule",{save:{...change,revision,store_entryid}});
    return ruleView(result?.update);
  }
  async function rules() {
    await checkSession();
    const store_entryid = ownStore()?.store;
    verifyIds(store_entryid);
    if (ruleSupport()) {
      try { return ruleView((await dispatch("vigrulesmodule",{list:{store_entryid}}))?.list); }
      catch { /* Missing or outdated extension. The native fallback is read-only. */ }
    }
    return {items:await list("rulesmodule",{store_entryid}),revision:null};
  }
  return {contact,saveContact,appointment,saveEvent,draft,search,beginSearch,absence,saveAbsence,rules,saveRule};
}
