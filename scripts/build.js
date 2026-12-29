"use strict";

// Only named public sources go into the downloadable source archive.
// No local configuration, deployment host or installed dependencies enter it.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {execFileSync} = require("node:child_process");
const esbuild = require("esbuild");
const {version, license} = require("../package.json");
const sources = require("../source.json");
const data = file => fs.readFileSync(file,"utf8");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const pkg = "dist/package";
const app = pkg + "/web/";
const name = "vig-mobile-community-" + version;
if (!/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/.test(version)) throw Error("Invalid version");
for (const file of sources) {
  if (!/^[\w.][\w./-]*$/.test(file) || file.includes("..") || !fs.lstatSync(file).isFile() ||
      fs.realpathSync(file) !== path.resolve(file)) throw Error("Invalid source path: " + file);
}
function tar(target,cwd,files) {
  execFileSync("tar",["--format=ustar","--mtime=@0","--owner=0","--group=0","--numeric-owner",
    "--mode=644","-czf",target,"-C",cwd,"--",...files.toSorted()],{stdio:"inherit"});
}
const sum = (root,files)=>files.map(f=>hash(root+"/"+f)+"  "+f+"\n").join("");
fs.mkdirSync(app,{recursive:true});
fs.mkdirSync(pkg+"/nginx",{recursive:true});
tar(app+"source.tar.gz",".",sources);
execFileSync(process.execPath,["scripts/preview.js"],{stdio:"inherit"});
const embeddedSource = fs.readFileSync(app+"source.tar.gz").toString("base64");
const offline = data("preview/VIG-Mobile.html").replace('<button id="prefs-reset"',
  '<a download="'+name+'-source.tar.gz" href="data:application/gzip;base64,'+embeddedSource+
  '" class="community-source">VIG Mobile '+version+' · '+license+' · Quellcode</a>\n        <button id="prefs-reset"');
if (!offline.includes(embeddedSource)) throw Error("Offline source offer missing");
fs.writeFileSync("dist/"+name+"-demo.html",offline);
const files = ["site","operations","session-cache","grommunio-api","mail-model","mail-move","calendar",
  "gestures","settings","sidebar","editor","contacts","pwa","content","signatures","account","mail-query",
  "search","app","start"];
const build = {bundle:true,platform:"browser",target:"es2022",minify:true};
esbuild.buildSync({...build,entryPoints:["app/eml-worker.mjs"],outfile:app+"eml-worker.js"});
const asset = file=>file+"?v="+hash(app+file).slice(0,16);
esbuild.buildSync({...build,stdin:{contents:files.map(f=>data("app/"+f+".js")).join("\n;\n")},
  define:{VIG_MAIN:"true",VIG_WORKER:JSON.stringify(asset("eml-worker.js"))},outfile:app+"mail.js"});
fs.writeFileSync(app+"styles.css",["styles","layout-choice","brand"].map(f=>data("app/"+f+".css")).join("\n"));
const policy = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https:", "manifest-src data:", "connect-src 'self' blob:",
  "form-action 'self'", "frame-src 'self'", "base-uri 'none'"
].join("; ");
const source = '<a class="community-source" href="/web/vig-mobile/source.tar.gz" download>VIG Mobile '+
  version+' · '+license+' · Quellcode</a>';
const layout = data("app/layout-choice.html")+source+"\n";
const html = data("app/index.html")
  .replace("./favicon.png","data:image/png;base64,"+fs.readFileSync("app/favicon.png").toString("base64"))
  .replace(/<meta name="grommunio-api-url".*?>/, '<meta http-equiv="Content-Security-Policy" content="'+policy+'">\n'+
    '  <meta name="referrer" content="same-origin">\n  <meta name="vig-host" content="__VIG_HOST__">')
  .replace(/  <script .*?<\/script>\n/g,"")
  .replace("</head>",'  <script defer src="/web/vig-mobile/'+asset("mail.js")+'"></script>\n</head>')
  .replace('href="./styles.css"','href="/web/vig-mobile/'+asset("styles.css")+'"')
  .replace('action="../grommunio.php','action="/web/grommunio.php')
  .replace('href="../" target="_blank"','href="/web/index.php" target="_blank"')
  .replace('Die App öffnet die mobile Vorschau.', 'Die App öffnet die mobile Ansicht.')
  .replace('<main>', '<p id="startup-link">VIG Mobile · <a href="/web/index.php">Desktopansicht öffnen</a></p>\n  <main hidden>')
  .replace('<button id="prefs-reset"',layout+'<button id="prefs-reset"')
  .replace('<button id="retry"',layout+'<button id="retry"');
if (!html.includes('method="post" action="/web/grommunio.php?service=authenticate"') ||
    html.split("source.tar.gz").length!==3 || !html.includes("__VIG_HOST__") ||
    /(?:src|href|action)="(?:\.|https?:)/.test(html) || /demoMailbox|vig-mobile-preview/.test(data(app+"mail.js"))) {
  throw Error("Unexpected entry point or missing source link");
}
fs.writeFileSync(app+"index.html",html);
for (const size of [192,512]) fs.copyFileSync("app/icon-"+size+".png",app+"icon-"+size+".png");
fs.copyFileSync("node_modules/postal-mime/LICENSE.txt",app+"LICENSE-postal-mime.txt");
const assets = ["index.html","styles.css","mail.js","eml-worker.js","icon-192.png","icon-512.png",
  "LICENSE-postal-mime.txt","source.tar.gz"];
const payload = ["setup.sh","README.md","README.de.md","SECURITY.md","LICENSE","NOTICE.md",
  "nginx/site.conf","nginx/devices.conf","nginx/automatic.conf"];
for (const file of payload) fs.copyFileSync(file,pkg+"/"+file);
payload.push(...assets.map(f=>"web/"+f));
fs.writeFileSync(pkg+"/SHA256SUMS",sum(pkg,payload));
tar("dist/"+name+".tar.gz",pkg,[...payload,"SHA256SUMS"]);
fs.writeFileSync("dist/SHA256SUMS",sum("dist",[name+".tar.gz",name+"-demo.html"]));
console.log("Built "+name+" in dist/");
