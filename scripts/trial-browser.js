// Browser-trial adapter: implements the renderer's window.yous surface with
// browser-native APIs only (File/object URLs, downloads, localStorage,
// MediaRecorder). Injected by scripts/build-trial.mjs into the single-file
// trial; never shipped in the Electron build. Features that genuinely need
// Electron/FFmpeg reject with an honest Arabic message, and the trial shell
// disables their buttons.
(() => {
  'use strict';
  const registry = new Map(); // assetId -> { file, url, asset }
  const exportJobs = new Map();
  const listeners = { exportReady: new Set(), exportUpdate: new Set(), motion: new Set() };
  const unsupported = (what) => Promise.reject(new Error(`${what} غير متاح في نسخة تجربة المتصفح — يحتاج النسخة الكاملة Electron`));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const sanitize = (name) => (name || 'yous-pro').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'yous-pro';

  window.__YOUS_MEDIA_URL__ = (assetId) => registry.get(assetId)?.url || '';
  window.__YOUS_TRIAL__ = { registry, exportJobs };

  function download(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fileName;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return fileName;
  }
  function pickFiles(accept, multiple = true) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = accept; input.multiple = multiple;
      input.style.display = 'none';
      document.body.append(input);
      let settled = false;
      const done = (files) => { if (!settled) { settled = true; input.remove(); resolve(files); } };
      input.addEventListener('change', () => done([...input.files]));
      input.addEventListener('cancel', () => done([]));
      // Fallback for browsers without the cancel event.
      window.addEventListener('focus', () => setTimeout(() => {
        if (!input.files?.length) done([]);
      }, 600), { once: true });
      input.click();
    });
  }
  async function sha256(file) {
    try {
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch { return `browser-${file.size}-${file.lastModified}`; }
  }
  function probeMedia(file, url, kind) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('انتهت مهلة فحص الملف')), 15000);
      const fail = () => { clearTimeout(timeout); reject(new Error('تعذّر فك ترميز هذا الملف في متصفحك')); };
      if (kind === 'image') {
        const img = new Image();
        img.onload = () => { clearTimeout(timeout); resolve({ width: img.naturalWidth, height: img.naturalHeight }); };
        img.onerror = fail; img.src = url;
        return;
      }
      const el = document.createElement(kind === 'video' ? 'video' : 'audio');
      el.preload = 'metadata'; el.playsInline = true;
      el.onloadedmetadata = () => {
        clearTimeout(timeout);
        const durationSec = Number.isFinite(el.duration) ? el.duration : undefined;
        resolve(kind === 'video'
          ? { width: el.videoWidth || undefined, height: el.videoHeight || undefined, durationSec, fps: { num: 30, den: 1 } }
          : { durationSec });
      };
      el.onerror = fail; el.src = url;
    });
  }
  const KIND_BY_EXT = {
    mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', mkv: 'video', avi: 'video',
    mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio', opus: 'audio',
    png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', bmp: 'image', avif: 'image',
  };
  async function importFiles(files, reuseId) {
    const assets = []; const errors = [];
    for (const file of files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const kind = file.type.startsWith('video/') ? 'video'
        : file.type.startsWith('audio/') ? 'audio'
        : file.type.startsWith('image/') ? 'image' : KIND_BY_EXT[ext];
      if (!kind) { errors.push(`«${file.name}»: نوع غير مدعوم في التجربة`); continue; }
      const url = URL.createObjectURL(file);
      try {
        const probe = await probeMedia(file, url, kind);
        const asset = {
          id: reuseId || uid(), name: file.name, kind, state: 'online',
          size: file.size, mtimeMs: file.lastModified || Date.now(),
          contentHash: await sha256(file),
          probe: { container: ext || file.type, ...probe },
        };
        registry.set(asset.id, { file, url, asset });
        assets.push(asset);
      } catch (e) {
        URL.revokeObjectURL(url);
        errors.push(`«${file.name}»: ${e.message} (جرّب MP4/WebM للفيديو وMP3/WAV للصوت وPNG/JPG للصور)`);
      }
    }
    return { canceled: files.length === 0, assets, errors };
  }

  // ---- captions SRT/VTT (parse + format, browser side) ----
  const parseTime = (s) => {
    const m = s.trim().match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
    if (!m) return null;
    return (((+m[1] || 0) * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4].padEnd(3, '0');
  };
  function parseCaptions(text) {
    const cues = [];
    for (const block of text.replace(/\r\n?/g, '\n').split(/\n\n+/)) {
      const lines = block.split('\n').filter((l) => l.trim() !== '');
      const timing = lines.find((l) => l.includes('-->'));
      if (!timing) continue;
      const [a, b] = timing.split('-->');
      const startMs = parseTime(a); const endMs = parseTime(b);
      const body = lines.slice(lines.indexOf(timing) + 1).join('\n').trim();
      if (startMs === null || endMs === null || endMs <= startMs || !body) continue;
      cues.push({ id: uid(), startMs, endMs, text: body.replace(/<[^>]+>/g, '') });
    }
    if (!cues.length) throw new Error('لم يُعثر على cues صالحة في الملف');
    return cues.sort((x, y) => x.startMs - y.startMs);
  }
  const fmtTime = (ms, sep) => {
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
  };
  const formatCaptions = (cues, format) => format === 'vtt'
    ? 'WEBVTT\n\n' + cues.map((c) => `${fmtTime(c.startMs, '.')} --> ${fmtTime(c.endMs, '.')}\n${c.text}`).join('\n\n') + '\n'
    : cues.map((c, i) => `${i + 1}\n${fmtTime(c.startMs, ',')} --> ${fmtTime(c.endMs, ',')}\n${c.text}`).join('\n\n') + '\n';

  // ---- .cube LUT parse (1D/3D) ----
  function parseCube(text, fileName) {
    let size = 0; let dimension = 3; const data = [];
    let title = fileName.replace(/\.cube$/i, '');
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const upper = line.toUpperCase();
      if (upper.startsWith('TITLE')) { title = line.replace(/^TITLE\s+"?|"?$/gi, '') || title; continue; }
      if (upper.startsWith('LUT_3D_SIZE')) { size = parseInt(line.split(/\s+/)[1], 10); dimension = 3; continue; }
      if (upper.startsWith('LUT_1D_SIZE')) { size = parseInt(line.split(/\s+/)[1], 10); dimension = 1; continue; }
      if (/^(DOMAIN_|LUT_)/.test(upper)) continue;
      const parts = line.split(/\s+/).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) data.push(...parts);
    }
    const expected = dimension === 3 ? size ** 3 * 3 : size * 3;
    if (!size || size > 256 || data.length !== expected) throw new Error('ملف LUT غير صالح أو حجمه غير مدعوم');
    return { id: uid(), name: title, dimension, size, data };
  }

  // ---- audio decode helpers (waveform / silence) ----
  let audioCtx = null;
  async function decodeAsset(assetId) {
    const entry = registry.get(assetId);
    if (!entry) throw new Error('الوسيط غير موجود في جلسة المتصفح — أعد استيراده');
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx.decodeAudioData(await entry.file.arrayBuffer());
  }

  // ---- browser export: canvas.captureStream + MediaRecorder (WebM) ----
  function emitExport(info) { for (const fn of listeners.exportUpdate) fn({ ...info }); }
  async function startBrowserExport(request) {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      throw new Error('متصفحك لا يدعم MediaRecorder — التصدير التجريبي غير متاح هنا');
    }
    const fps = Math.max(1, request.fps.num / request.fps.den);
    const canvas = document.createElement('canvas');
    canvas.width = request.width; canvas.height = request.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    let audioCtxExport = null; const sources = [];
    if (request.includeAudio && request.audio.length) {
      try {
        audioCtxExport = new (window.AudioContext || window.webkitAudioContext)();
        const dest = audioCtxExport.createMediaStreamDestination();
        const master = audioCtxExport.createGain();
        master.gain.value = Math.pow(10, (request.masterAudio?.gainDb || 0) / 20);
        master.connect(dest);
        stream.addTrack(dest.stream.getAudioTracks()[0]);
        const t0 = audioCtxExport.currentTime + 0.05;
        for (const seg of request.audio) {
          const entry = registry.get(seg.assetId);
          if (!entry) continue;
          try {
            const buffer = await audioCtxExport.decodeAudioData(await entry.file.arrayBuffer());
            const src = audioCtxExport.createBufferSource();
            src.buffer = buffer; src.playbackRate.value = seg.speed || 1;
            const gain = audioCtxExport.createGain();
            gain.gain.value = Math.pow(10, ((seg.gainDb || 0) + (seg.trackAudio?.gainDb || 0)) / 20);
            const pan = audioCtxExport.createStereoPanner
              ? audioCtxExport.createStereoPanner() : null;
            if (pan) { pan.pan.value = Math.max(-1, Math.min(1, seg.pan || 0)); src.connect(gain).connect(pan).connect(master); }
            else src.connect(gain).connect(master);
            src.start(t0 + seg.startSec, seg.sourceInSec, seg.durationSec * (seg.speed || 1));
            sources.push(src);
          } catch { /* undecodable segment: export continues silently for it */ }
        }
      } catch { audioCtxExport = null; }
    }
    const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = new MediaRecorder(stream, {
      mimeType: mime || undefined,
      videoBitsPerSecond: Math.max(200_000, (request.videoBitrateKbps || 8000) * 1000),
    });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const id = uid();
    const job = {
      id, state: 'running', progress: 0, framesWritten: 0,
      frameCount: request.frameCount, targetName: `${sanitize(request.suggestedName)}.webm`,
    };
    exportJobs.set(id, { job, request, canvas, ctx, track, recorder, chunks, sources, audioCtxExport, fps, canceled: false });
    recorder.start(200);
    setTimeout(() => { for (const fn of listeners.exportReady) fn(id); }, 0);
    return { canceled: false, job: { ...job } };
  }

  const settingsKey = 'yous-trial-preferences-v1';
  const recoveryKey = 'yous-trial-recovery-v1';
  const emptyCache = () => ({ proxy: { bytes: 0, files: 0 }, analysis: { bytes: 0, files: 0 } });

  window.yous = {
    platform: 'browser-trial',
    // project: JSON download/upload (same document schema; media files are
    // session-bound, so assets from another session reopen as offline).
    async openProject() {
      const [file] = await pickFiles('.json,.youspro,application/json', false);
      if (!file) return { canceled: true };
      let project;
      try { project = JSON.parse(await file.text()); }
      catch { throw new Error('الملف ليس مشروع JSON صالحاً لنسخة التجربة'); }
      if (project && Array.isArray(project.mediaPool)) {
        for (const asset of project.mediaPool) {
          if (!registry.has(asset.id)) asset.state = 'offline';
        }
      }
      return { canceled: false, project, fileName: file.name };
    },
    async saveProject(project) {
      const fileName = download(
        new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }),
        `${sanitize(project.name)}.youspro.json`);
      return { canceled: false, fileName };
    },
    async importAssets() {
      const files = await pickFiles('video/*,audio/*,image/*,.mkv,.mov,.flac,.opus');
      return importFiles(files);
    },
    async importDroppedFiles(files) { return importFiles([...files]); },
    async relinkAsset(assetId) {
      const [file] = await pickFiles('video/*,audio/*,image/*,.mkv,.mov,.flac,.opus', false);
      if (!file) return null;
      const { assets, errors } = await importFiles([file], assetId);
      if (!assets.length) throw new Error(errors.join(' · ') || 'فشلت إعادة الربط');
      return assets[0];
    },
    async refreshAsset(assetId) { return registry.get(assetId)?.asset || null; },
    async listRecovery() {
      try {
        const raw = localStorage.getItem(recoveryKey);
        if (!raw) return [];
        const item = JSON.parse(raw);
        return [{ projectId: 'trial', projectName: item.project?.name || 'مشروع',
          savedAt: item.savedAt, sizeBytes: raw.length }];
      } catch { return []; }
    },
    async writeRecovery(project) {
      try {
        localStorage.setItem(recoveryKey, JSON.stringify({ project, savedAt: new Date().toISOString() }));
        return true;
      } catch { return false; }
    },
    async loadRecovery() {
      try {
        const item = JSON.parse(localStorage.getItem(recoveryKey));
        if (item?.project?.mediaPool) {
          for (const a of item.project.mediaPool) if (!registry.has(a.id)) a.state = 'offline';
        }
        return item ? { project: item.project, savedAt: item.savedAt } : null;
      } catch { return null; }
    },
    async discardRecovery() { localStorage.removeItem(recoveryKey); return true; },
    setDirty() {},
    confirmClose() {},
    onRequestSaveAndClose() { return () => {}; },
    onOpenExternalProject() { return () => {}; },
    // proxy: not available in browser trial (buttons disabled by the shell)
    async ensureProxy(assetId) {
      return { assetId, state: 'failed', progress: 0, error: 'البروكسي غير متاح في نسخة تجربة المتصفح' };
    },
    async cancelProxy() { return false; },
    async clearProxyCache() { return 0; },
    async listProxies() { return []; },
    onProxyUpdate() { return () => {}; },
    // export (WebM via MediaRecorder, real-time)
    startExport: startBrowserExport,
    async exportFrame(jobId, index, rgba) {
      const entry = exportJobs.get(jobId);
      if (!entry || entry.canceled) return;
      const { canvas, ctx, track, job, fps } = entry;
      const image = new ImageData(new Uint8ClampedArray(rgba), canvas.width, canvas.height);
      ctx.putImageData(image, 0, 0);
      if (track?.requestFrame) track.requestFrame();
      job.framesWritten = index + 1;
      job.progress = job.frameCount ? job.framesWritten / job.frameCount : 1;
      emitExport(job);
      await new Promise((r) => setTimeout(r, 1000 / fps));
    },
    async finishExport(jobId) {
      const entry = exportJobs.get(jobId);
      if (!entry) throw new Error('مهمة تصدير غير معروفة');
      const { job, recorder, chunks, request } = entry;
      const blob = await new Promise((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' }));
        recorder.stop();
      });
      entry.sources.forEach((s) => { try { s.stop(); } catch {} });
      entry.audioCtxExport?.close().catch(() => {});
      if (entry.canceled) {
        job.state = 'canceled'; emitExport(job);
        return { ...job };
      }
      download(blob, job.targetName);
      if (request.captionSidecar) {
        const ext = request.captionSidecar.format;
        download(new Blob([request.captionSidecar.content], { type: 'text/plain;charset=utf-8' }),
          job.targetName.replace(/\.webm$/i, `.${ext}`));
      }
      job.state = 'done'; job.progress = 1;
      job.summary = {
        durationSec: request.frameCount / entry.fps, width: request.width,
        height: request.height, fps: entry.fps,
        videoCodec: (recorder.mimeType || 'webm').includes('vp9') ? 'VP9 (متصفح)' : 'WebM (متصفح)',
        hasAudio: request.includeAudio && request.audio.length > 0,
        audioCodec: request.includeAudio && request.audio.length ? 'Opus (متصفح)' : undefined,
        sizeBytes: blob.size,
      };
      emitExport(job);
      return { ...job };
    },
    async cancelExport(jobId) {
      const entry = exportJobs.get(jobId);
      if (!entry) return false;
      entry.canceled = true; entry.job.state = 'canceled';
      try { entry.recorder.stop(); } catch {}
      emitExport(entry.job);
      return true;
    },
    async listExports() { return [...exportJobs.values()].map((e) => ({ ...e.job })); },
    onExportUpdate(fn) { listeners.exportUpdate.add(fn); return () => listeners.exportUpdate.delete(fn); },
    onExportReady(fn) { listeners.exportReady.add(fn); return () => listeners.exportReady.delete(fn); },
    async saveSnapshot(data, format = 'png') {
      const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      const fileName = download(new Blob([data], { type: mime }), `yous-pro-snapshot.${format}`);
      return { canceled: false, fileName };
    },
    async assetThumbnail(assetId, atSec, width) {
      const entry = registry.get(assetId);
      if (!entry) return null;
      try {
        const canvas = document.createElement('canvas');
        const w = Math.min(640, Math.max(48, width || 320));
        if (entry.asset.kind === 'image') {
          const img = new Image();
          await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = entry.url; });
          canvas.width = w; canvas.height = Math.max(1, Math.round(w * img.naturalHeight / img.naturalWidth));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        } else if (entry.asset.kind === 'video') {
          const video = document.createElement('video');
          video.muted = true; video.playsInline = true; video.preload = 'auto';
          await new Promise((res, rej) => {
            video.onloadedmetadata = res; video.onerror = rej; video.src = entry.url;
          });
          video.currentTime = Math.min(atSec || 0, Math.max(0, (video.duration || 1) - 0.05));
          await new Promise((res) => { video.onseeked = res; setTimeout(res, 3000); });
          canvas.width = w;
          canvas.height = Math.max(1, Math.round(w * video.videoHeight / Math.max(1, video.videoWidth)));
          canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        } else return null;
        return { dataUrl: canvas.toDataURL('image/jpeg', 0.82) };
      } catch { return null; }
    },
    async importFont() {
      const [file] = await pickFiles('.ttf,.otf,.woff,.woff2', false);
      if (!file) return { canceled: true };
      if (file.size > 16 * 1024 * 1024) return { canceled: false, error: 'الخط أكبر من 16MB' };
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (!['ttf', 'otf', 'woff', 'woff2'].includes(ext)) {
        return { canceled: false, error: 'صيغة خط غير مدعومة (ttf/otf/woff/woff2)' };
      }
      const buf = await file.arrayBuffer();
      const hash = await sha256(file);
      const familyName = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 80) || 'خط مستخدم';
      const mime = ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff'
        : ext === 'otf' ? 'font/otf' : 'font/ttf';
      let binary = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 32768) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
      }
      const dataUrl = `data:${mime};base64,${btoa(binary)}`;
      try { localStorage.setItem(`yous-font51:${hash}`, dataUrl); } catch { /* session only */ }
      return {
        canceled: false, dataUrl,
        record: {
          id: uid(), familyName, fileName: file.name, format: ext, mime,
          contentHash: /^[0-9a-f]{64}$/.test(hash) ? hash : undefined,
          sizeBytes: file.size, addedAt: new Date().toISOString(),
        },
      };
    },
    async loadFont(record) {
      try {
        const dataUrl = localStorage.getItem(`yous-font51:${record.contentHash}`);
        return dataUrl ? { dataUrl } : null;
      } catch { return null; }
    },
    async searchOpenverse() {
      return { results: [], error: 'بحث Openverse في النسخة الكاملة Electron (تنزيل آمن مع الترخيص) — غير متاح في تجربة المتصفح' };
    },
    importOpenverse() { return unsupported('استيراد Openverse'); },
    async importLut() {
      const [file] = await pickFiles('.cube', false);
      if (!file) return { canceled: true };
      if (file.size > 8 * 1024 * 1024) throw new Error('ملف LUT أكبر من 8MB');
      return { canceled: false, lut: parseCube(await file.text(), file.name), fileName: file.name };
    },
    async audioWaveform(assetId, buckets) {
      const buffer = await decodeAsset(assetId);
      const data = buffer.getChannelData(0);
      const peaks = [];
      const per = Math.max(1, Math.floor(data.length / buckets));
      for (let i = 0; i < buckets; i++) {
        let min = 0; let max = 0;
        for (let j = i * per; j < Math.min(data.length, (i + 1) * per); j += 16) {
          if (data[j] < min) min = data[j];
          if (data[j] > max) max = data[j];
        }
        peaks.push({ min, max });
      }
      return { peaks, durationSec: buffer.duration };
    },
    async audioSpectrogram(assetId) {
      // 5.4: real STFT magnitudes from decoded samples (bounded DFT).
      const buffer = await decodeAsset(assetId);
      const data = buffer.getChannelData(0);
      const fftSize = 1024, bins = 64, maxCols = 160, floorDb = -90;
      const hop = Math.max(512, Math.floor(data.length / maxCols));
      const columns = [];
      for (let start = 0; start + fftSize <= data.length && columns.length < maxCols; start += hop) {
        const col = [];
        for (let b = 0; b < bins; b++) {
          const lo = Math.floor((b / bins) ** 2 * (fftSize / 2));
          const hi = Math.max(lo + 1, Math.floor(((b + 1) / bins) ** 2 * (fftSize / 2)));
          let peak = floorDb;
          for (let k = lo; k < hi; k++) {
            let re = 0, im = 0;
            for (let i = 0; i < fftSize; i += 2) {
              const hann = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (fftSize - 1));
              const ang = -2 * Math.PI * k * i / fftSize;
              re += data[start + i] * hann * Math.cos(ang);
              im += data[start + i] * hann * Math.sin(ang);
            }
            const mag = Math.hypot(re, im) / (fftSize / 8);
            peak = Math.max(peak, Math.max(floorDb, Math.min(0, 20 * Math.log10(mag + 1e-12))));
          }
          col.push(Math.round(peak * 10) / 10);
        }
        columns.push(col);
      }
      return { columns, bins, sampleRate: buffer.sampleRate, fftSize, durationSec: buffer.duration, floorDb };
    },
    async audioSilence(assetId, thresholdDb, minDurationSec) {
      const buffer = await decodeAsset(assetId);
      const data = buffer.getChannelData(0);
      const threshold = Math.pow(10, thresholdDb / 20);
      const regions = []; let start = null;
      const step = Math.max(1, Math.floor(buffer.sampleRate / 100));
      for (let i = 0; i < data.length; i += step) {
        let peak = 0;
        for (let j = i; j < Math.min(data.length, i + step); j += 8) peak = Math.max(peak, Math.abs(data[j]));
        const silent = peak < threshold;
        if (silent && start === null) start = i / buffer.sampleRate;
        if (!silent && start !== null) {
          const end = i / buffer.sampleRate;
          if (end - start >= minDurationSec) regions.push({ startSec: start, endSec: end });
          start = null;
        }
      }
      if (start !== null && buffer.duration - start >= minDurationSec) {
        regions.push({ startSec: start, endSec: buffer.duration });
      }
      return regions;
    },
    measureLoudnessMix() { return unsupported('قياس الجهارة BS.1770 الكامل'); },
    async prepareRecording() { return !!(navigator.mediaDevices?.getUserMedia); },
    async saveRecording(wav, name) {
      const file = new File([wav], name || 'تعليق.wav', { type: 'audio/wav' });
      const { assets, errors } = await importFiles([file]);
      if (!assets.length) throw new Error(errors.join(' · ') || 'تعذّر حفظ التسجيل');
      return { asset: assets[0] };
    },
    trackMotion() { return unsupported('التتبع'); },
    stabilizeMotion() { return unsupported('التثبيت'); },
    async cancelMotion() { return false; },
    onMotionUpdate(fn) { listeners.motion.add(fn); return () => listeners.motion.delete(fn); },
    async importCaptions() {
      const [file] = await pickFiles('.srt,.vtt,text/plain', false);
      if (!file) return { canceled: true };
      const format = file.name.toLowerCase().endsWith('.vtt') ? 'vtt' : 'srt';
      return { canceled: false, cues: parseCaptions(await file.text()), format, fileName: file.name };
    },
    async exportCaptions(request) {
      const fileName = download(
        new Blob([formatCaptions(request.cues, request.format)], { type: 'text/plain;charset=utf-8' }),
        `${sanitize(request.suggestedName)}.${request.format}`);
      return { canceled: false, fileName };
    },
    async getSettings() {
      try {
        const raw = localStorage.getItem(settingsKey);
        if (raw) return { preferences: JSON.parse(raw), recoveredFromCorrupt: false };
      } catch { /* fall through to defaults marker */ }
      return { preferences: window.__YOUS_DEFAULT_PREFS__, recoveredFromCorrupt: false };
    },
    async setSettings(preferences) {
      try { localStorage.setItem(settingsKey, JSON.stringify(preferences)); } catch {}
      return preferences;
    },
    async importSettings() {
      const [file] = await pickFiles('.json,application/json', false);
      if (!file) return { canceled: true };
      return { canceled: false, preferences: JSON.parse(await file.text()), fileName: file.name };
    },
    async exportSettings(preferences) {
      const fileName = download(
        new Blob([JSON.stringify(preferences, null, 2)], { type: 'application/json' }),
        'yous-pro-settings.json');
      return { canceled: false, fileName };
    },
    async cacheStats() { return emptyCache(); },
    async clearCache() { return { removedFiles: 0, stats: emptyCache() }; },
    async getDiagnostics() {
      return {
        appVersion: '5.8.0 (تجربة متصفح)', platform: navigator.platform || 'browser',
        arch: 'web', electronVersion: '—', chromeVersion: navigator.userAgent,
        nodeVersion: '—',
        ffmpeg: { available: false, version: null, source: 'missing' },
        ffprobe: { available: false, version: null, source: 'missing' },
        update: { state: 'not-configured', messageAr: 'نسخة تجربة متصفح — لا تحديث تلقائي' },
        cache: emptyCache(),
      };
    },
    async exportDiagnosticLog(lines) {
      const fileName = download(
        new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }),
        'yous-pro-trial-log.txt');
      return { canceled: false, fileName };
    },
    async updateStatus() {
      return { state: 'not-configured', messageAr: 'نسخة تجربة متصفح — لا تحديث تلقائي' };
    },
    // 6.0 honest stubs: no native C++ core / hw encoder in the browser.
    async engineInfo() {
      return { nativeAvailable: false, nativeVersion: null, cpuThreads: 0,
        simd: [], gpuDeviceNode: false, backends: [], hwEncoders: [],
        hwEncoderProven: [], platform: 'browser', arch: 'web',
        error: 'المحرك الأصلي متاح في نسخة Electron فقط' };
    },
    async engineBench() { throw new Error('قياس المحرك الأصلي يحتاج نسخة Electron'); },
    // 5.2 honest stubs: no system FFmpeg / transcription engine in browser.
    async ffmpeg52Status() {
      return { source: 'missing', available: false, version: null,
        customFileName: null, customConfigured: false,
        messageAr: 'FFmpeg المخصص متاح في نسخة Electron فقط' };
    },
    async ffmpeg52Pick() { throw new Error('اختيار FFmpeg مخصص يحتاج نسخة Electron'); },
    async ffmpeg52Clear() { return this.ffmpeg52Status(); },
    async transcriptionStatus() {
      return { engineAvailable: false, engineSource: 'missing',
        engineMessageAr: 'محرك التفريغ غير متاح في نسخة المتصفح التجريبية',
        models: [] };
    },
    async transcriptionDownload() { throw new Error('تنزيل نموذج التفريغ يحتاج نسخة Electron'); },
    async transcriptionDownloadCancel() { return false; },
    async transcriptionImport() { throw new Error('استيراد نموذج التفريغ يحتاج نسخة Electron'); },
    async transcriptionDelete() { return this.transcriptionStatus(); },
    async transcriptionRun() { throw new Error('التفريغ المحلي يحتاج نسخة Electron ومحرك whisper-cli'); },
    async transcriptionCancel() { return false; },
    onTranscriptionProgress() { return () => {}; },
  };
})();
