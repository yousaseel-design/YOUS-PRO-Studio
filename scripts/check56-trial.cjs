const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = {};
  for (const [w, h] of [[1600, 900], [1280, 720], [390, 844]]) {
    const win = new BrowserWindow({ width: w, height: h, show: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const errors = [];
    win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errors.push(m); });
    await win.loadFile(process.argv[process.argv.length - 1]);
    await new Promise((r) => setTimeout(r, 2500));
    await win.webContents.executeJavaScript(`(() => {
      document.getElementById('btn-start-enter')?.click();
      const skip = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('تخط'));
      if (skip) skip.click();
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    out[`${w}x${h}`] = await win.webContents.executeJavaScript(`(() => {
      const vis = (id) => { const e = document.getElementById(id); if (!e) return null;
        const r = e.getBoundingClientRect();
        return { hidden: e.hidden, w: Math.round(r.width), h: Math.round(r.height) }; };
      const stage = document.getElementById('preview-stage')?.getBoundingClientRect();
      const banner = document.getElementById('electron-warning');
      const ws = document.getElementById('workspace');
      return { title: document.title,
        overflowX: document.documentElement.scrollWidth > innerWidth + 1,
        stage: stage ? Math.round(stage.width) + 'x' + Math.round(stage.height) : null,
        stagePct: stage ? Math.round(stage.width * stage.height / (innerWidth * innerHeight) * 1000) / 10 : null,
        bannerH: banner && !banner.hidden ? Math.round(banner.getBoundingClientRect().height) : 0,
        cols: ws ? getComputedStyle(ws).gridTemplateColumns : null,
        rows: ws ? getComputedStyle(ws).gridTemplateRows : null,
        library: vis('library-panel'), preview: vis('preview-panel'),
        inspector: vis('inspector-panel'), timeline: vis('timeline-panel'),
        topbar: vis('topbar'), wsbar: vis('workspace-bar') };
    })()`);
    out[`${w}x${h}`].errors = errors.slice(0, 3);
    win.close();
  }
  console.log('CHECK56 ' + JSON.stringify(out));
  app.exit(0);
});
