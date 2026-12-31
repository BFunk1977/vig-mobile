"use strict";

(async () => {
  if (!VigSite.online) {
    if (typeof VIG_MAIN === "undefined" || !VIG_MAIN) await mountMail(demoMailbox());
    return;
  }
  if (VigSite.release && !VigSite.start()) return;

  const api = window.VigGrommunio;
  const screen = document.getElementById("login-screen");
  const main = document.querySelector("main");
  const note = document.getElementById("login-note");
  const connection = document.getElementById("connection");
  const retry = connection.querySelector("button");
  const signature = document.getElementById("signature-panel");
  const template = document.getElementById("login-template");
  // Both mobile entry points share one preference. Keep the preview separate.
  const nameKey = "vig.mobile.login-name:" + VigSite.assets;
  const autoKey = "vig.mobile.auto-login:" + VigSite.assets;
  const installed = VigSite.release && window.top === window &&
    (matchMedia("(display-mode: standalone)").matches || navigator.standalone === true);
  let automatic, autoTimer, waitingForForm = false;
  let autoInfo, autoHint;
  let mounted = false, suspended = false, checking = false, waiting = false;
  let form, submit, remember, pending = false, loginTimer, retryTimer, failures = 0, generation = 0;

  function validName(name) {
    return typeof name === "string" && name.length <= 512 && name.trim() !== "" && !/[\x00-\x1f\x7f]/.test(name);
  }
  function stopAutoLogin() {
    clearTimeout(autoTimer);
    waitingForForm = false;
    if (autoInfo && autoInfo.textContent !== autoHint) autoInfo.textContent = autoHint;
  }
  function forgetAutoLogin() {
    stopAutoLogin();
    if (automatic) automatic.checked = automatic.defaultChecked = false;
    try { localStorage.removeItem(autoKey); }
    catch { note.textContent = "Die automatische Anmeldung konnte auf diesem Gerät nicht ausgeschaltet werden."; }
  }
  function waitForAutofill() {
    // Allow a valid form even without :autofill styling.
    // Use native validation without inspecting either credential. Only wait
    // after a negative session check, until the user takes over the form.
    clearTimeout(autoTimer);
    waitingForForm = true;
    const start = performance.now();
    function attempt() {
      if (!waitingForForm || suspended || document.hidden) return;
      if (screen.hidden || pending || !automatic.checked || !remember.checked) return stopAutoLogin();
      const elapsed = performance.now() - start;
      if (elapsed >= 15000) {
        stopAutoLogin();
        autoInfo.textContent = "Formular noch nicht freigegeben. Tippe ins Passwortfeld und wähle den gespeicherten Zugang aus.";
        return;
      }
      if (checking || !form.matches(":valid")) {
        if (elapsed > 1200 && autoInfo.textContent === autoHint) {
          autoInfo.textContent = "Warte auf die Freigabe durch den Passwortmanager …";
        }
        autoTimer = setTimeout(attempt,200);
        return;
      }
      stopAutoLogin();
      try {
        if (localStorage.getItem(autoKey) !== "on") return;
        // Consume before submitting. Only a confirmed login can re-enable it.
        localStorage.removeItem(autoKey);
      } catch { return; }
      form.requestSubmit(submit);
    }
    autoTimer = setTimeout(attempt,250);
  }
  function restoreName(allowAuto) {
    let name;
    let enabled = false;
    try {
      name = localStorage.getItem(nameKey);
      enabled = installed && validName(name) && localStorage.getItem(autoKey) === "on";
      remember.disabled = false;
    } catch {
      remember.disabled = true;
      note.textContent = "Der Gerätespeicher ist gesperrt. Du kannst dich trotzdem anmelden.";
    }
    remember.checked = remember.defaultChecked = validName(name);
    form.elements.username.defaultValue = remember.checked ? name : "";
    automatic.closest("label").hidden = !installed || remember.disabled;
    automatic.checked = automatic.defaultChecked = enabled;
    if (enabled && allowAuto) waitForAutofill();
  }

  function conceal() {
    document.querySelectorAll("dialog[open]:not(#signature-panel)").forEach(dialog => dialog.close());
    signature.hidden = true;
    main.hidden = true;
  }
  function finishLogin() {
    clearTimeout(loginTimer);
    pending = false;
    if (submit) {
      submit.disabled = false;
      submit.textContent = "Anmelden";
    }
  }
  function login(allowAuto = false) {
    stopAutoLogin();
    if (pending) finishLogin();
    clearTimeout(retryTimer);
    failures = 0;
    generation++;
    conceal();
    if (signature.open) signature.close();
    connection.hidden = true;
    document.title = "Anmeldung · VIG Mobile";
    screen.hidden = false;
    if (form) return restoreName(allowAuto);
    template.before(template.content.cloneNode(true));
    form = document.getElementById("login");
    submit = form.querySelector("button");
    remember = document.getElementById("remember-name");
    automatic = document.getElementById("auto-login");
    autoInfo = document.getElementById("auto-login-info");
    autoHint = autoInfo.textContent;
    restoreName(allowAuto);
    automatic.onchange = () => {
      automatic.defaultChecked = automatic.checked;
      if (automatic.checked) remember.checked = remember.defaultChecked = true;
      else forgetAutoLogin();
    };
    remember.onchange = () => {
      // The response frame resets the form before verification completes.
      remember.defaultChecked = remember.checked;
      if (remember.checked) return;
      forgetAutoLogin();
      try {
        localStorage.removeItem(nameKey);
        form.elements.username.defaultValue = "";
      } catch {
        note.textContent = "Der gespeicherte Name konnte nicht entfernt werden. Bitte prüfe die Website-Daten.";
      }
    };
    // The browser submits the native form. Never read credentials or frame contents.
    form.onsubmit = event => {
      stopAutoLogin();
      if (checking || pending) return event.preventDefault();
      clearTimeout(retryTimer);
      failures = 0;
      pending = submit.disabled = true;
      submit.textContent = "Anmeldung läuft …";
      note.textContent = "";
      loginTimer = setTimeout(verify, 20000);
    };
    screen.querySelector("iframe").onload = () => {
      if (pending) {
        form.reset();
        verify();
      }
    };
  }
  function connecting(failed) {
    retry.hidden = !failed;
    connection.querySelector("p").textContent = failed
      ? "Die Verbindung zu grommunio ist unterbrochen. Deine Sitzung wird erneut geprüft."
      : "Verbindung mit grommunio wird hergestellt …";
    connection.hidden = false;
  }
  async function verify() {
    if (document.hidden || suspended) return;
    if (checking) { waiting = true; return; }
    checking = true;
    clearTimeout(retryTimer);
    const version = generation;
    const resume = mounted && screen.hidden;
    let result;
    try {
      result = resume ? {username:await api.checkSession()} : await api.openSession();
    } catch {
      if (version !== generation) return;
      if (screen.hidden) {
        connecting(true);
      } else if (installed && (pending || waitingForForm)) {
        // A missing status response says nothing about the previous POST.
        // Pause autofill and retry only the read-only session check.
        clearTimeout(autoTimer);
        clearTimeout(loginTimer);
        note.textContent = "Verbindung unterbrochen. Die Sitzung wird erneut geprüft …";
      } else {
        stopAutoLogin();
        finishLogin();
        note.textContent = "Sitzung nicht erreichbar. Bitte erneut versuchen.";
        return;
      }
      retryTimer = setTimeout(verify, Math.min(30000, 1000 * 2 ** failures++));
      return;
    } finally {
      checking = false;
      if (waiting) {
        waiting = false;
        if (version !== generation) queueMicrotask(verify);
      }
    }
    if (version !== generation || document.hidden || suspended) return;
    if (failures) note.textContent = "";
    failures = 0;
    if (!result) {
      if (pending) {
        finishLogin();
        note.textContent = "Anmeldung nicht bestätigt. Bitte prüfe deine Eingaben.";
      } else if (screen.hidden) login(true);
      else if (waitingForForm) waitForAutofill();
      else note.textContent ||= "Noch keine Sitzung. Für die zentrale Anmeldung bitte grommunio Web verwenden.";
      return;
    }
    stopAutoLogin();
    // Only a confirmed form sign-in can enable the next automatic sign-in.
    if (pending && remember.checked && validName(result.username)) {
      try {
        if (localStorage.getItem(nameKey) !== result.username) localStorage.removeItem(autoKey);
        localStorage.setItem(nameKey, result.username);
        if (installed && automatic.checked) localStorage.setItem(autoKey,"on");
      } catch { alert("Angemeldet. Die Anmeldeoptionen konnten auf diesem Gerät nicht gespeichert werden."); }
    }
    finishLogin();
    form?.reset();
    if (result.reload) {
      // A torn-down account must never reuse the previous mailbox.
      location.replace(location.href);
      return;
    }
    screen.hidden = connection.hidden = true;
    note.textContent = "";
    signature.hidden = main.hidden = false;
    if (resume) {
      window.dispatchEvent(new Event("vig-resumed"));
      return;
    }
    mounted = true;
    // The initial successful login already included the session check.
    // Avoid reloading the document and repeating it before the first list.
    try {
      await mountMail(api);
    } catch {
      if (!screen.hidden) return;
      conceal();
      connecting(true);
      connection.querySelector("p").textContent = "Die App konnte nicht gestartet werden.";
      retry.onclick = () => location.reload();
    }
  }

  function suspend() {
    if (suspended) return;
    // Device unlock can temporarily hide the login form. Pause until wake()
    // has verified the session again, without reviving a cancelled attempt.
    clearTimeout(autoTimer);
    suspended = true;
    generation++;
    clearTimeout(retryTimer);
    conceal();
  }
  function wake() {
    if (!suspended || document.hidden) return;
    suspended = false;
    if (screen.hidden) connecting(false);
    verify();
  }
  window.addEventListener("vig-session-ended", event => {
    if (event.detail === "logout") forgetAutoLogin();
    // A regular refresh can also discover expiry while the app is hidden.
    // wake() checks again before a suspended form can be submitted.
    login(mounted && (checking || suspended || document.hidden) && event.detail === "inactive");
  });
  if (installed) {
    const takeOver = () => { if (!screen.hidden) stopAutoLogin(); };
    for (const type of ["keydown","paste","compositionstart","drop"]) {
      document.addEventListener(type,takeOver,true);
    }
    screen.addEventListener("pointerdown", event => {
      if (event.target.closest("input,button,a,label")) takeOver();
    },true);
    screen.addEventListener("beforeinput", event => {
      if (event.target === document.activeElement && event.inputType && event.inputType !== "insertReplacementText") takeOver();
    },true);
  }
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", event => { if (event.persisted) wake(); });
  document.addEventListener("visibilitychange", () => document.hidden ? suspend() : wake());
  window.addEventListener("online", () => {
    if (!connection.hidden || (failures && (pending || waitingForForm))) verify();
  });
  window.addEventListener("focus", () => { if (!screen.hidden && !pending) verify(); });
  document.getElementById("retry").onclick = retry.onclick = verify;
  conceal();
  connecting(false);
  if (document.hidden) suspend();
  else await verify();
})();
