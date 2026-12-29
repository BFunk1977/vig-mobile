"use strict";

function mountAccount(source,node,notice,unsaved,getFolders) {
  const $ = id => document.getElementById(id);
  const panel = $("account-panel"), body = $("tool-body");
  let version = 0, closed = false, writing = false;
  function show(title) {
    $("tool-title").textContent = title;
    body.replaceChildren();
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
    return ++version;
  }
  const action = (name,fn,style="primary") => {
    const button = node("button",style,name);
    button.onclick = fn;
    body.append(button);
    return button;
  };
  function field(text,type,value,key) {
    const label = node("label","",text);
    const input = node(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
    input.autocomplete = "off";
    input.id = key;
    if (type === "checkbox") input.checked = !!value;
    else input.value = value || "";
    label.append(input);
    body.append(label);
    return input;
  }
  async function load(title,method,render) {
    const id = show(title);
    body.textContent = "Wird geladen …";
    try {
      const result = await method();
      if (id !== version || closed || !panel.open) return;
      body.replaceChildren();
      render(result);
    } catch { if (id === version && !closed) body.textContent = "Abruf fehlgeschlagen. Bitte erneut öffnen."; }
  }
  const local = seconds => {
    if (!seconds) return "";
    const date = new Date(seconds*1000);
    return new Date(+date - date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };
  const time = input => input.value ? +new Date(input.value)/1000 : 0;
  function absence(data) {
    const enabled = field("Automatisch antworten","checkbox",Number(data.set),"oof-set");
    const start = field("Ab (leer für sofort)","datetime-local",local(data.from),"oof-start");
    const end = field("Bis (leer für unbegrenzt)","datetime-local",local(data.until),"oof-end");
    const subject = field("Betreff intern","text",data.internal_subject,"oof-subject");
    const reply = field("Antwort intern","textarea",data.internal_reply,"oof-text");
    const external = field("Auch extern antworten","checkbox",Number(data.allow_external),"oof-external");
    const everyone = field("Auch außerhalb meiner Kontakte","checkbox",Number(data.external_audience),"oof-all");
    const outside = field("Betreff extern","text",data.external_subject,"oof-ext-subject");
    const message = field("Antwort extern","textarea",data.external_reply,"oof-ext-text");
    external.onchange = () => {
      for (const input of [everyone,outside,message]) input.parentElement.hidden = !external.checked;
    };
    external.onchange();
    const status = node("p","danger");
    status.setAttribute("role","alert");
    body.append(status);
    action("Speichern",async () => {
      if (writing || closed) return;
      const props = {set:enabled.checked ? 1 : 0, from:time(start),until:time(end),
        internal_subject:subject.value,internal_reply:reply.value,
        allow_external:external.checked ? 1 : 0,external_audience:everyone.checked ? 1 : 0,
        external_subject:outside.value,external_reply:message.value};
      if (enabled.checked && (!reply.value.trim() || (external.checked && !message.value.trim()))) {
        status.textContent = "Bitte die aktivierten Antworten ausfüllen.";
        return;
      }
      if (enabled.checked && props.until && props.until <= (props.from || Date.now()/1000)) {
        status.textContent = "Bitte das Ende prüfen.";
        return;
      }
      if (source.checkSession && !confirm("Automatische Antworten für " + source.account +
          (enabled.checked ? external.checked ? " auch extern aktivieren?" : " intern aktivieren?" : " ausschalten?"))) return;
      writing = body.inert = true;
      const id = version;
      try {
        await source.saveAbsence(data,props);
        if (!closed && version === id) { panel.close(); notice("Abwesenheit gespeichert"); }
      } catch {
        if (!closed) status.textContent = "Speichern nicht bestätigt. Bitte neu öffnen und die Einstellungen prüfen.";
      } finally { writing = body.inert = false; }
    });
  }

  function rules(view) {
    const {items:rows,revision} = view, targets = getFolders();
    const labels = {1:"Verschieben",2:"Kopieren",3:"Antworten",4:"Abwesenheitsantwort",7:"Weiterleiten",
      8:"Umleiten",9:"Eigenschaften setzen",10:"Löschen",11:"Als gelesen markieren"};
    const fields = {subject:"Betreff",body:"Nachrichtentext",sender:"Absenderadresse"};
    const edit = !!revision && !!source.saveRule;
    const hint = !edit ? "Nur Ansicht. Der Standardserver ersetzt beim Speichern alle Regeln und entfernt Outlook-Clientregeln." :
      source.checkSession ? "Neue Regeln gelten für eingehende E-Mails. Komplexe Regeln sind nur lesbar." :
      "Übungsregeln der Demo. Änderungen bleiben bis zum Neuladen erhalten.";
    body.replaceChildren(node("p","note",hint));
    if (!rows.length) body.append(node("p","","Keine Regeln vorhanden."));
    const persist = async (mode,index,values = {}) => {
      if (writing || closed || !edit) return;
      const prompt = mode === "remove" ? "Regel entfernen" : mode === "toggle" ? "Regelstatus ändern" : "Regel speichern";
      if ((source.checkSession || mode === "remove") && !confirm(prompt + " für " + source.account + "?")) return;
      writing = body.inert = true;
      const id = version;
      try {
        const updated = await source.saveRule(revision,{mode,index:rows[index]?.index,...values});
        if (!closed && version === id) rules(updated);
      } catch {
        if (!closed && version === id) body.prepend(node("p","danger","Änderung nicht bestätigt. Bitte die Regeln neu öffnen und prüfen."));
      } finally { writing = body.inert = false; }
    };
    function select(text,id,choices,selected) {
      const label = node("label","",text), input = node("select");
      input.id = id;
      for (const [value,name] of choices) input.add(new Option(name,value));
      input.value = selected;
      label.append(input);
      body.append(label);
      return input;
    }
    function form(index) {
      const props = rows[index]?.props;
      body.replaceChildren();
      const name = field("Name","text",props?.rule_name,"rule-name");
      const key = select("Wenn","rule-field",Object.entries(fields),props?.field || "subject");
      const term = field("Folgenden Text enthält","text",props?.term,"rule-term");
      const task = select("Dann","rule-action",[11,1,2].map(value => [value,labels[value]]),props?.rule_actions[0].action || 11);
      const target = select("Zielordner","rule-folder",[["","Ordner auswählen"],...targets.map(f => [f.id,f.name])],props?.target || "");
      name.required = term.required = true;
      task.onchange = () => {
        target.parentElement.hidden = task.value === "11";
        target.required = !target.parentElement.hidden;
      };
      task.onchange();
      action("Regel speichern",() => {
        name.value = name.value.trim();
        term.value = term.value.trim();
        if (!name.reportValidity() || !term.reportValidity() || !target.reportValidity()) return;
        persist(props ? "edit" : "create",index,{name:name.value,field:key.value,term:term.value,
          action:Number(task.value),target:target.required ? target.value : ""});
      });
      action("Abbrechen",() => rules(view),"link");
    }
    for (const [i,row] of rows.entries()) {
      const p = row.props || {};
      const details = node("details","rule");
      details.append(node("summary","",((p.rule_state & 1) ? "Aktiv · " : "Aus · ") + (p.rule_name || "Regel " + (i+1))));
      if (p.term) details.append(node("p","",fields[p.field] + " enthält „" + p.term + "“"));
      const terms = [];
      function visit(value,depth) {
        if (!value || typeof value !== "object" || depth > 12) return;
        if (value[0] === 3 && typeof value[1]?.[0] === "object") {
          for (const text of Object.values(value[1][0])) if (typeof text === "string" && text.length < 256) terms.push(text);
        } else for (const entry of Object.values(value)) visit(entry,depth+1);
      }
      visit(p.rule_condition,0);
      if (terms.length) details.append(node("p","","Suchbegriffe · " + terms.join(", ")));
      for (const a of p.rule_actions || []) details.append(node("p","",labels[a.action] || "Weitere Serveraktion"));
      if (p.target) details.append(node("p","",targets.find(f => f.id === p.target)?.name || "Anderer Zielordner"));
      body.append(details);
      if (edit && row.editable) {
        const change = node("button","","Bearbeiten");
        change.onclick = () => form(i);
        const toggle = node("button","",p.rule_state & 1 ? "Ausschalten" : "Einschalten");
        toggle.onclick = () => persist("toggle",i);
        const remove = node("button","danger","Entfernen");
        remove.onclick = () => persist("remove",i);
        details.append(change,toggle,remove);
      }
    }
    if (edit) action("Neue Regel",() => form(rows.length));
  }

  $("account-tools").hidden = !source.absence;
  $("absence").onclick = () => load("Abwesenheit",source.absence,absence);
  $("rules").onclick = () => load("Mailregeln",source.rules,rules);
  $("logout").hidden = !source.logout;
  $("logout").onclick = async () => {
    if (writing || closed || !confirm((unsaved() ? "Ungespeicherte Eingaben gehen verloren. " : "") +
        "Von grommunio abmelden? Das beendet auch die Webmail-Sitzung in anderen Tabs dieses Browsers.")) return;
    $("logout").disabled = true;
    try {
      await source.logout();
    } catch {
      $("drawer").close();
      if (!closed) notice("Abmeldung nicht bestätigt. Bitte Verbindung prüfen.");
    } finally { $("logout").disabled = false; }
  };
  return {clear() { closed = true; version++; body.replaceChildren(); }};
}
