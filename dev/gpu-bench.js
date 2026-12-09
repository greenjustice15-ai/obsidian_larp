// GPU frame-time benchmark, run inside Obsidian via `dev/gpu-bench.sh`.
// Feeds the open Synapse view a synthetic graph (nothing is read from or written to the vault),
// renders N frames with gl.finish() after each (so CPU + GPU time is included), then restores
// the real vault data. Usage of the result: median / p95 frame time per configuration.
// Options (set by gpu-bench.sh): globalThis.__syBench = { n: nodes, labels: true|false }.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const leaf = app.workspace.getLeavesOfType("synapse-graph-view").find((l) => l.getViewState().state.mode === "global");
  const e = leaf.view.engine;
  const gl = e.renderer.gl;
  const origGet = e.host.getData;
  const origS = { ...e.s };
  const synth = (n, m) => {
    let s = 12345;
    const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    const nodes = [];
    for (let i = 0; i < n; i++)
      nodes.push({ id: `bench/${i % 40}/n${i}.md`, title: `n${i}`, kind: 0, folder: `bench/${i % 40}`, tags: [], props: {}, ctime: i, mtime: i, date: i, words: 100, headings: 0, links: 0, backlinks: 0 });
    const A = new Uint32Array(m), B = new Uint32Array(m);
    for (let k = 0; k < m; k++) {
      const a = Math.floor(r() * n);
      let b = r() < 0.85 ? (Math.floor(r() * (n / 40)) * 40 + (a % 40)) % n : Math.floor(r() * n);
      if (b === a) b = (a + 40) % n;
      A[k] = a; B[k] = b;
    }
    return { nodes, edgeA: A, edgeB: B, edgeW: new Float32Array(m).fill(1), edgeKind: new Uint8Array(m), signature: `bench-${n}-${m}` };
  };
  const measure = (frames) => {
    let T = performance.now() + 1e6;
    const t = [];
    const px = new Uint8Array(4);
    for (let i = 0; i < frames; i++) {
      e.camera.yaw += 0.01; // force a fresh view every frame
      T += 1000 / 60;
      const t0 = performance.now();
      e.frame(T);
      gl.finish();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // forces a full pipeline sync
      t.push(performance.now() - t0);
    }
    t.sort((a, b) => a - b);
    return { median: +t[t.length >> 1].toFixed(2), p95: +t[Math.floor(t.length * 0.95)].toFixed(2), max: +t[t.length - 1].toFixed(2) };
  };
  const opt = globalThis.__syBench ?? {};
  const N = opt.n ?? 20000;
  const out = { canvas: [e.canvas.clientWidth, e.canvas.clientHeight], dpr: window.devicePixelRatio };
  try {
    e.host.getData = async () => synth(N, N * 3);
    Object.assign(e.s, { dustPerNode: 5, simBlend: 0, quality: "high", introGrowth: false, cacheLayout: false, labelsOn: !!opt.labels, labelMode: "always", labelMax: 120 });
    await e.reload("settings");
    for (let i = 0; i < 200 && (e.n !== N || e.morphT < 1); i++) { await wait(100); let T = performance.now(); for (let k = 0; k < 6; k++) e.frame((T += 17)); }
    measure(30); // warm-up
    out.config = { nodes: e.n, points: e.D, edges: e.edgeCount, quality: e.s.quality, labels: e.s.labelsOn };
    out.high = measure(240);
    out.labelsShown = e.lastLabels.length;
    if (opt.labels) {
      e.s.labelsOn = false;
      out.highNoLabels = measure(240);
      e.s.labelsOn = true;
    }
    // live: the real requestAnimationFrame loop (fps cap 60 and uncapped), camera rotating.
    // Counts real renders; needs a visible Obsidian window (hidden windows get no frames).
    const live = async (cap) => {
      Object.assign(e.s, { fpsCap: cap, autoRotate: true, rotateIdle: 0, pauseUnfocused: false });
      Object.assign(e, { fpsT0: 0, fpsFrames: 0, lastFrame: 0, nextDue: 0 }); // drop the synthetic clock
      const rr = e.renderer.render;
      let n = 0;
      e.renderer.render = function (f) { n++; return rr.call(this, f); };
      e.requestRender();
      await wait(500);
      n = 0;
      const t0 = performance.now();
      await wait(3000);
      e.renderer.render = rr;
      return document.visibilityState === "visible" ? +((n * 1000) / (performance.now() - t0)).toFixed(1) : "window hidden";
    };
    out.liveFps = { cap60: await live("60"), uncapped: await live("0") };
    Object.assign(e.s, { fpsCap: "60", autoRotate: false });
    e.s.quality = "auto";
    out.autoLevel0 = measure(240);
    out.autoLevelAfter = e.autoLevel;
    // full-HD canvas (the pane may be small); CSS size drives the drawing buffer size
    e.s.quality = "high";
    const st = e.canvas.style.cssText;
    e.canvas.style.cssText += ";width:1920px;height:1080px";
    out.fullHd = { canvas: [e.canvas.clientWidth, e.canvas.clientHeight], ...measure(240) };
    e.canvas.style.cssText = st;
  } finally {
    e.host.getData = origGet;
    Object.assign(e.s, origS);
    Object.assign(e, { autoLevel: 0, fpsT0: 0, fpsFrames: 0, lastFrame: 0, nextDue: 0 });
    await e.reload("settings");
  }
  return JSON.stringify(out);
})();
