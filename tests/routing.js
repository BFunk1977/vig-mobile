"use strict";
// Local Nginx with a Unix socket and dummy desktop. Simulate TLS termination
// in the test config only. No real web server, TLS material or HTTP listener.
const fs=require("node:fs"), path=require("node:path"), http=require("node:http");
const assert=require("node:assert/strict");
const {spawn,execFileSync}=require("node:child_process");
const {once}=require("node:events");
const {setTimeout:wait}=require("node:timers/promises");
const nginx=process.env.NGINX_PATH||"/usr/sbin/nginx";
const host="demo2.example.invalid";
assert.notEqual(process.getuid(),0);
// Unix socket names are short even when the checkout is nested deeply.
const dir=fs.mkdtempSync(path.join(require("node:os").tmpdir(),"vig-rt-")), socket=dir+"/n.sock";
execFileSync("bash",[path.resolve("dist/package/setup.sh"),"render",host],{cwd:dir});
fs.renameSync(dir+"/rendered/web",dir+"/app");
fs.writeFileSync(dir+"/enabled","");
const mobile=fs.readFileSync(dir+"/app/index.html");
const phone="Mozilla/5.0 (Linux; Android) Mobile";
const opt={Cookie:"vig_layout=mobile"};
function request(uri,headers={},method="GET") {
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:socket,method,path:uri,agent:false,
      headers:{Host:host,"User-Agent":phone,Accept:"text/html","Sec-Fetch-Dest":"document","Sec-Fetch-Mode":"navigate",...headers}},res=>{
      const chunks=[];
      res.on("data",b=>chunks.push(b));
      res.on("end",()=>{ delete res.headers.date; resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}); });
    });
    req.on("error",reject);
    req.setTimeout(3000,()=>req.destroy(new Error("timeout")));
    req.end();
  });
}
async function run(mode,test) {
  function conf(file) {
    return fs.readFileSync(dir+"/rendered/nginx/"+file+".conf","utf8")
      .replaceAll("/srv/www/vig-mobile-community",dir).replaceAll("$https","$http_x_test_tls")
      .replace("include /usr/share/grommunio-common/nginx/security.conf;","");
  }
  const file=dir+"/nginx.conf";
  fs.writeFileSync(file,[
    "daemon off; master_process off; pid "+dir+"/test.pid; error_log stderr crit; events {}",
    "http { access_log off;", ...["client_body","proxy","fastcgi","uwsgi","scgi"].map(k=>k+"_temp_path "+dir+"/"+k+";"),
    mode ? conf("devices") : "", "server {listen unix:"+socket+";",
    mode ? conf("site") : "", mode==="automatic"?conf("automatic"):"",
    'location = /web/ {rewrite ^ /web/index.php last;}',
    'location / {return 200 "desktop|$request_method|$uri|$args";}', "}}"
  ].join("\n"));
  const args=["-p",dir+"/","-c",file,"-e","stderr"];
  execFileSync(nginx,["-t","-q",...args]);
  const child=spawn(nginx,args,{stdio:"inherit"});
  const stopped=once(child,"exit");
  try{
    for(let i=0;i<100 && !fs.existsSync(socket) && child.exitCode===null;i++) await wait(25);
    assert(fs.existsSync(socket));
    await test();
  }finally{if(child.exitCode===null) child.kill("SIGQUIT"); await stopped;}
}
const get=(uri,headers,method)=>request(uri,{"X-Test-TLS":"on",...headers},method);
(async()=>{
  const cases=[
    ...["Windows","CrOS","Android TV","Googlebot Android Mobile","X11; Linux","Macintosh Safari",""].map(ua=>["/web/",{"User-Agent":ua}]),
    ["/web/",{"User-Agent":"Windows Android",...opt}],["/web/",{Host:"other.example.invalid"}],
    ["/web/",{Cookie:"vig_layout=desktop"}],["/web/",{"Sec-Fetch-Dest":"iframe",...opt}],
    ["/web/",{"Sec-Fetch-Mode":"cors",...opt}],["/web/",{Accept:"application/json"}],["/web/",{"X-Test-TLS":"off"}],
    ["/web/",opt,"POST"],["/web/",opt,"HEAD"],["/web/?folder=x"],["/web/index.php"],
    ["/web/grommunio.php",opt,"POST"],["/web/index.php?load=download_message"],
    ["/web/client/resources/css/grommunio.css"],["/web/vig-mobile-preview/"],["/other/"]
  ];
  const original=[];
  await run(null,async()=>{ for(const args of cases) original.push(await get(...args)); });
  for (const mode of ["direct","automatic"]) await run(mode,async()=>{
    for (const [i,args] of cases.entries()) assert.deepEqual(await get(...args),original[i],"Changed desktop case "+i);
    for(const device of [phone,"iPhone","iPad","Android Tablet","Kindle Fire"]) {
      const result=await get("/web/",{"User-Agent":device});
      assert.equal(result.body.equals(mobile),mode==="automatic");
    }
    assert.equal((await get("/web/",{"User-Agent":"Macintosh",...opt})).body.equals(mobile),mode==="automatic");
    const base="/web/vig-mobile/";
    for(const name of fs.readdirSync(dir+"/app")) {
      const resp=await get(base+name);
      assert.equal(resp.status,200,name);
      assert(resp.body.equals(fs.readFileSync(dir+"/app/"+name)),name);
      assert.match(resp.headers["cache-control"],/no-store/);
    }
    assert((await get(base)).body.equals(mobile));
    assert.match((await get(base+"mail.js?v=1234567890abcdef")).headers["cache-control"],/max-age=2592000/);
    for(const file of ["setup.sh","entry","index.php","private.txt","mail.js.bak"]) assert.equal((await get(base+file)).status,404);
    assert.equal((await get(base,{Host:"other.invalid"})).status,404);
    assert.equal((await request(base)).status,404);
    assert.equal((await get(base+"mail.js",{},"POST")).status,403);
    for(const name of ["enabled","app/index.html","app/mail.js","app/styles.css","app/eml-worker.js","app/source.tar.gz"]) {
      fs.renameSync(dir+"/"+name,dir+"/hold");
      assert.deepEqual((await get("/web/")).body,original[0].body);
      if(name==="enabled") assert.equal((await get(base)).status,404);
      fs.renameSync(dir+"/hold",dir+"/"+name);
    }
    console.log("OK",mode,cases.length,"unchanged desktop/API requests, devices, fallback, files");
  });
})().catch(err=>{console.error(err);process.exitCode=1;})
  .finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
