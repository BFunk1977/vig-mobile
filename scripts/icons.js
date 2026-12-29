"use strict";
// Render the included vector locally. Runtime builds use the checked-in PNGs.
const {chromium} = require("playwright-core");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page = await browser.newPage({offline:true});
    const svg = fs.readFileSync("app/icon.svg").toString("base64");
    for (const size of [128,192,512]) {
      await page.setViewportSize({width:size,height:size});
      await page.setContent('<style>body{margin:0}img{display:block;width:100%}</style><img src="data:image/svg+xml;base64,'+svg+'">');
      await page.locator("img").evaluate(img=>img.decode());
      await page.screenshot({path:size===128?"app/favicon.png":"app/icon-"+size+".png",omitBackground:true});
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err); process.exitCode=1;});
