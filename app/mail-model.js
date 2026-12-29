"use strict";

const VigMail = (() => {
  const clean = (...values) => values.find(v => typeof v === "string" && v.trim())?.trim() || "";
  const kinds = ["inbox", "drafts", "sent", "archive", "wastebasket", "outbox", "junk"];
  // Mail entries of grommunio's hierarchy.ui.TreeSorter.folderOrder.
  // Archive is an ordinary IPF.Note in the desktop hierarchy.
  const folderOrder = ["inbox", "drafts", "outbox", "sent", "IPF.Note", "wastebasket", "junk", "IPF.Note.OutlookHomepage"];
  const specialFolders = ["syncissues", "conflicts", "localfailures", "serverfailures", "favorites", "publicfolders"];

  function folderRank(kind, props, id, containerClass) {
    if (specialFolders.some(key => props["default_folder_" + key] === id)) return folderOrder.length;
    const key = kind === "folder" || kind === "archive" ? containerClass || "IPF.Note" : kind;
    const rank = folderOrder.indexOf(key);
    return rank < 0 ? folderOrder.length : rank;
  }

  // The PHP hierarchy is flat with parent_entryid. Older fixtures may already be nested.
  function folders(stores, language = "de") {
    const collator = new Intl.Collator(language);
    // The primary store also contains links to folders of shared stores.
    // Resolve each link within the indicated store, never by display name.
    const links = new Map();
    const favoritesRoot = stores.find(store => Array.isArray(store.favorites?.item))?.props?.common_view_entryid;
    for (const owner of stores) {
      if (!Array.isArray(owner.favorites?.item)) continue;
      for (const item of owner.favorites.item) {
        const id = item?.entryid || item?.props?.entryid;
        const storeId = item?.store_entryid || item?.props?.store_entryid || owner.store_entryid;
        if (!id || !storeId) continue;
        if (!links.has(storeId)) links.set(storeId, new Map());
        links.get(storeId).set(id, item);
      }
    }
    const favorites = [];
    const result = stores.flatMap(store => {
      const props = store.props || {};
      const owner = props.mdb_provider === "9eb4770074e411ce8c5e00aa004254e2" ? props.mailbox_owner_name :
        props.mdb_provider === "78b2fa70aff711cd9bc800aa002fc45a" ? props.display_name : "";
      const compare = (a, b) => a.rank - b.rank || collator.compare(a.sortName, b.sortName);
      const ids = new Set([props.subtree_entryid, props.common_view_entryid, props.todolist_entryid, props.finder_entryid]);
      const rows = new Map();
      function collect(items, parent) {
        for (const item of items || []) {
          const p = item.props || {};
          const id = item.entryid || p.entryid || p.folder_entryid;
          if (store.store_entryid && id && !ids.has(id) && /^IPF\.Note(?:\.|$)/i.test(p.container_class || "IPF.Note")) {
            const name = clean(p.display_name, p.folder_name, "Ordner");
            const kind = kinds.find(k => props["default_folder_" + k] === id) || "folder";
            rows.set(id, {
              storeId: store.store_entryid, store: clean(props.display_name, props.user_name, "Postfach"),
              subtree:props.subtree_entryid, searchFolders:!!(Number(props.store_support_mask) & 4),
              primary: props.mdb_provider === "5494a1c0297f101ba58708002b2a2517",
              publicStore: props.mdb_provider === "78b2fa70aff711cd9bc800aa002fc45a",
              sharedKey: props.mdb_provider === "9eb4770074e411ce8c5e00aa004254e2" &&
                typeof props.user_name === "string" ? props.user_name.toLowerCase() : "",
              favoritesRoot, id, parent: item.parent_entryid || p.parent_entryid || parent, name, kind,
              rank: folderRank(kind, props, id, p.container_class),
              sortName: (owner ? name + " - " + owner : name).toLowerCase(),
              unread: Number(p.content_unread ?? p.unread_count ?? 0), children: []
            });
          }
          collect(item.folders?.item, id);
        }
      }
      collect(store.folders?.item);
      for (const [id, link] of links.get(store.store_entryid) || []) {
        // Saved searches can exist only in favorites. Never create a search,
        // change its criteria or offer it as a move destination.
        const search = Number(link.props?.folder_type) === 2;
        if (search && !rows.has(id) && !ids.has(id)) collect([link]);
        const row = rows.get(id);
        if (!row) continue;
        row.favoriteOnly = search;
        row.desktopFavorite = true;
        const shared = props.mdb_provider === "9eb4770074e411ce8c5e00aa004254e2";
        const rank = shared ? folderRank("folder", {}, id, link.props?.container_class) : row.rank;
        favorites.push({row, rank});
      }
      const roots = [];
      for (const row of rows.values()) {
        (rows.get(row.parent)?.children || roots).push(row);
      }
      const branch = [];
      function visit(row, depth) {
        if (!rows.delete(row.id)) return;
        row.depth = depth;
        branch.push(row);
        for (const child of row.children.sort(compare)) visit(child, depth + 1);
      }
      for (const row of roots.sort(compare)) visit(row, 0);
      for (const row of rows.values()) visit(row, 0);
      return branch;
    });
    favorites.sort((a,b) => a.rank - b.rank || collator.compare(a.row.sortName, b.row.sortName));
    favorites.forEach(({row}, index) => { row.favoriteIndex = index; });
    return result;
  }

  // Accept original ExtJS records and dispatcher list items. Never invoke open(), fetch
  // a body or parse HTML. An already-loaded plain text body can be displayed directly.
  function message(record, folder) {
    const get = typeof record.get === "function" ? key => record.get(key) : key => record.props?.[key];
    const outgoing = ["drafts", "outbox", "sent"].includes(folder.kind);
    const addr = clean(get("sent_representing_smtp_address"), get("sent_representing_email_address"), get("sender_email_address"));
    const sender = clean(get("sent_representing_name"), get("sender_name"), addr, "Unbekannter Absender");
    const to = clean(get("display_to"));
    const stamp = (outgoing && get("client_submit_time")) || get("message_delivery_time") || get("last_modification_time");
    const numeric = Number(stamp);
    const date = stamp && new Date(Number.isFinite(numeric) ? (numeric < 1e11 ? numeric * 1000 : numeric) : stamp);
    const flags = get("message_flags");
    const body = typeof get("body") === "string" ? get("body") : "";
    return {
      id: record.entryid || get("entryid"), sender, addr, to, cc: clean(get("display_cc")),
      flags: Number.isInteger(Number(flags)) && flags != null ? Number(flags) : null,
      flagStatus: Number(get("flag_status") || 0), flagIcon: Number(get("flag_icon") || 0),
      modified: Number(get("last_modification_time")),
      messageClass: get("message_class"), size: Number(get("message_size")),
      name: outgoing ? clean(to, "Ohne Empfänger") : sender,
      date: date && Number.isFinite(date.getTime()) ? date : null,
      subject: clean(get("subject"), "Ohne Betreff"),
      body, preview: clean(get("message_preview"), get("body_preview"), body).slice(0, 250),
      unread: !outgoing && (typeof record.isRead === "function" ? !record.isRead() : flags != null && !(Number(flags) & 1)),
      flag: Number(get("flag_status")) === 2,
      clip: !!get("hasattach") && !get("hide_attachments")
    };
  }

  function matches(mail, filter, term) {
    if (filter !== "all" && !mail[filter]) return false;
    const text = [mail.name, mail.sender, mail.addr, mail.to, mail.cc, mail.subject, mail.preview, mail.body];
    return !term || text.some(value => value.toLocaleLowerCase("de").includes(term.toLocaleLowerCase("de")));
  }

  // Selection is deliberately separate from routing. A small desktop window alone
  // must never opt into a phone layout.
  function isPhone({ userAgent, maxTouchPoints, coarse, width, height }) {
    return maxTouchPoints > 0 && coarse === true && Math.min(width, height) > 0 &&
      Math.min(width, height) <= 600 && /iPhone|iPod|Android.+Mobile/i.test(userAgent) &&
      !/iPad|Tablet|Windows NT/i.test(userAgent);
  }

  // Tablet hint for the isolated adapter. iPadOS may report a Mac user
  // agent. Keep non-touch desktops and Windows hybrids on the desktop path.
  function isTablet({userAgent, platform, maxTouchPoints, coarse, width, height}) {
    const short = Math.min(width,height);
    if (!coarse || !(maxTouchPoints > 0) || !(short >= 600 && short <= 1200) ||
        /Windows|CrOS|Android TV|SmartTV/i.test(userAgent)) return false;
    return /iPad|Android|Kindle|PlayBook|Silk\//i.test(userAgent) ||
      (platform === "MacIntel" && maxTouchPoints > 1 && /Macintosh/i.test(userAgent));
  }

  function destinations(rows, source) {
    return rows.filter(row => row.storeId === source.storeId && row.id !== source.id &&
      !row.favoriteOnly && !["sent","drafts","outbox"].includes(row.kind));
  }
  // Only accept bare SMTP addresses. Never infer recipients from display names.
  function recipients(to, cc, bcc) {
    const seen = new Set(), result = [];
    for (const [index, list] of [to, cc, bcc].entries()) {
      if (typeof list !== "string" || /[\r\n]/.test(list)) throw Error("Adresse ungültig");
      for (const raw of list.split(/[,;]/)) {
        const address = raw.trim();
        if (!address) continue;
        if (!/^[a-z0-9!#$%&'*+/=?^_{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_{|}~-]+)*@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(address) ||
            address.length > 254 || address.indexOf("@") > 64) throw Error("Bitte vollständige E-Mail-Adressen eingeben.");
        if (seen.has(address.toLowerCase())) throw Error("Eine Adresse steht mehrfach in der Empfängerliste.");
        seen.add(address.toLowerCase());
        result.push({recipient_type:index + 1, entryid:"", object_type:6, address_type:"SMTP",
          email_address:address, smtp_address:address, display_name:address});
      }
    }
    return result;
  }
  // A single selection must never expand into several recipients.
  function singleAddress(address) {
    try { return !/[,;]/.test(address) && recipients(address,"","").length === 1; }
    catch { return false; }
  }
  function replyList(data, own) {
    const seen = new Set([own.toLowerCase()]);
    function unique(list) {
      return list.filter(address => {
        if (!singleAddress(address)) return false;
        const key = address.trim().toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).join("; ");
    }
    return {to:unique(data.replyTo), cc:unique([...data.to,...data.cc])};
  }
  return { folders, message, matches, isPhone, isTablet, destinations, recipients, singleAddress, replyList };
})();
if (typeof module !== "undefined") module.exports = VigMail;
