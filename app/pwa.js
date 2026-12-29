"use strict";

(() => {
  if (!VigSite.online) return;
  // Never claim the desktop scope, even when the document was served at /web/.
  const base = new URL(VigSite.assets,location.origin).href;
  const icons = [192, 512].map(size => ({
    src: new URL("icon-" + size + ".png", base).href,
    sizes: size + "x" + size, type: "image/png"
  }));
  const manifest = {
    name: "VIG Mobile Community", short_name: "VIG Mobile", lang: "de",
    description: "E-Mail, Kontakte und Kalender", id: base, start_url: base, scope: base,
    launch_handler: {client_mode:"focus-existing"},
    display: "standalone", background_color: "#ffffff", theme_color: "#00796b", icons
  };
  function link(rel, href) {
    document.head.append(Object.assign(document.createElement("link"), {rel, href}));
  }
  link("apple-touch-icon", icons[0].src);
  link("manifest", "data:application/manifest+json," + encodeURIComponent(JSON.stringify(manifest)));

  const buttons = document.querySelectorAll(".install-app");
  const help = document.getElementById("install-help");
  const install = document.getElementById("install-now");
  const steps = document.getElementById("install-steps");
  const standalone = matchMedia("(display-mode: standalone)");
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let prompt, installed = false;
  function refresh() {
    const hide = installed || standalone.matches || navigator.standalone === true;
    for (const button of buttons) button.hidden = hide;
    if (hide) help.close();
    install.hidden = !prompt;
    steps.textContent = prompt ? "Füge VIG Mobile zu deinen Apps hinzu." : ios
      ? "Öffne diese Seite in Safari. Tippe auf „Teilen“ und dann auf „Zum Home-Bildschirm“. Aktiviere „Als Web-App öffnen“, falls angeboten, und tippe auf „Hinzufügen“."
      : "Öffne das Browsermenü. Wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“. Falls beides fehlt, öffne diese Seite in einem unterstützten Browser oder prüfe, ob die App bereits installiert ist.";
  }
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    prompt = event;
    refresh();
  });
  window.addEventListener("appinstalled", () => { installed = true; prompt = null; refresh(); });
  standalone.addEventListener("change", refresh);
  help.querySelector("button").onclick = () => help.close();
  async function offer() {
    if (prompt) {
      const current = prompt;
      prompt = null;
      help.close();
      try {
        await current.prompt();
        if ((await current.userChoice).outcome === "accepted") installed = true;
        refresh();
        return;
      } catch { refresh(); }
    }
    if (!help.open) help.showModal();
  }
  for (const button of buttons) button.onclick = offer;
  install.onclick = offer;
  refresh();
})();
