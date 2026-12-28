const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const htmlPath = process.argv[process.argv.length - 2];
const outDir = process.argv[process.argv.length - 1];
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 900, show: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(htmlPath);
  await sleep(2500);
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    await sleep(700);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name + '.png'), img.toPNG());
    console.log('shot', name, img.getSize());
  };
  const click = async (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) { el.click(); return true; } return false; })()`);
  // 1 start screen
  await js(`(() => { const s = document.getElementById('start-screen'); if (s && s.hidden) document.getElementById('btn-start-screen')?.click(); })()`);
  await shot('01-start');
  await click('#btn-start-enter');
  await sleep(800);
  await js(`(() => { for (const id of ['btn-motion-close','btn-captions-close','btn-color-close','btn-audio-close']) { const b=document.getElementById(id); const p=b?.closest('section,div'); if (b && p && !p.hidden) b.click(); } })()`);
  await js(`(() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('الجولة') && x.textContent.includes('تخط')); if(b) b.click(); })()`);
  await sleep(500);
  await shot('02-editor');
  // effects library: try elements tab then content52
  let ok = await click('.lib-tab[data-lib="elements"]');
  if (!ok) await click('.lib-tab[data-lib="content52"]');
  await sleep(1200);
  await shot('03-effects-library');
  await click('.lib-tab[data-lib="media"]');
  // timeline: click on timeline canvas/clip area
  await js(`(() => { const c = document.querySelector('#timeline-canvas, canvas.timeline, #timeline canvas'); if (c) { const r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('mousedown', {bubbles:true, clientX:r.left+r.width*0.35, clientY:r.top+40})); c.dispatchEvent(new MouseEvent('mouseup', {bubbles:true, clientX:r.left+r.width*0.35, clientY:r.top+40})); } })()`);
  await shot('04-timeline');
  await shot('05-inspector');
  await click('#btn-color-open');
  await sleep(900);
  await shot('06-color');
  await click('#btn-color-close');
  await click('#btn-audio-open');
  await sleep(900);
  await shot('07-audio');
  console.log('consoleErrors', JSON.stringify(errors.slice(0,5)));
  app.quit();
}).catch(e => { console.error(e); app.exit(1); });
