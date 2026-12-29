"use strict";

// Produce a portable, offline-only file with no dispatcher, login form or external assets.
const fs = require("node:fs");
const read = file => fs.readFileSync("app/" + file, "utf8");
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
const script = ["mail-model.js", "mail-move.js", "demo.js", "calendar.js", "gestures.js", "settings.js", "sidebar.js", "editor.js", "contacts.js", "content.js", "signatures.js", "account.js", "mail-query.js", "search.js", "app.js"].map(read).join("\n");
const html = read("index.html")
  .replace("./favicon.png", "data:image/png;base64," + fs.readFileSync("app/favicon.png").toString("base64"))
  .replace(/<meta name="grommunio-api-url".*?>/, '<meta http-equiv="Content-Security-Policy" content="' + policy + '">')
  .replace(/<link rel="stylesheet".*?>/, () => "<style>\n" + read("styles.css") + "\n" + read("brand.css") + "</style>")
  .replace(/  <script .*?<\/script>\n/g, "")
  .replace(/  <section id="login-screen"[\s\S]*?<\/section>/, () =>
    "<script>\n" + script + "\nmountMail(demoMailbox());\n</script>");
if (/grommunio\.php|<form|<script[^>]*src=/.test(html)) throw Error("Unexpected online content");
fs.mkdirSync("preview", { recursive: true });
fs.writeFileSync("preview/VIG-Mobile.html", html);
