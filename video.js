// 動画に字幕を入れて書き出す(端末の中だけで処理し、動画はどこにも送らない)
// 書き出しは WebCodecs(同梱の Mediabunny)で mp4、だめなら webm。WebCodecs が無い端末は canvas+MediaRecorder(実時間)
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  // 上限は実測で決めた値。書き出した動画は書き終わるまでメモリに置くため、長さに比例してメモリが増える
  // (Chrome で 1秒あたり約3.4MB、Safari で約5.5MB)。元の動画は少しずつ読むので、大きさ(4K 136MB・10分 425MB で確認)はメモリにほぼ効かない
  const MAX_BYTES = 1024 * 1024 * 1024; // 選べる動画の大きさ
  const MAX_SRC_SEC = 10 * 60; // 選べる動画の長さ
  const MAX_OUT_SEC = 180; // 書き出せる長さ(カット後)
  const OUT_LONG = 1920, OUT_SHORT = 1080, BITRATE = 6e6;
  const CAP_MAX = 28; // 字幕1枚の最大文字数
  const MB_URL = "vendor/mediabunny/mediabunny.min.mjs";

  // 動画編集はパソコンだけで出す。スマホ・タブレットは台本のコピーまで
  // UA だけに頼らず組み合わせて判定する(e は deviceEnv() の形。テストからも呼べるよう純粋な関数にしている)
  function isPcEditor(e) {
    const ua = String(e.ua || ""), tp = e.maxTouchPoints || 0;
    if (/iPhone|iPod|iPad/.test(ua)) return false;
    if (/Macintosh/.test(ua) && tp > 1) return false; // iPadOS は Mac を名乗る(Mac にタッチ画面は無い)
    if (/Android/.test(ua)) return false; // タブレットも含む
    if (/Mobile|Tablet|Silk|Kindle|PlayBook|BB10|webOS|Opera Mini|IEMobile/i.test(ua)) return false;
    if (e.uaMobile === true) return false; // Client Hints の Sec-CH-UA-Mobile
    // 指が主で、マウス等が無く、画面が小さい端末(PC版サイトを名乗る Android タブレット等)。Windows のタッチ端末は除く
    if (e.coarse && !e.fine && e.width > 0 && e.width <= 1024 && !/Windows/.test(ua)) return false;
    return true;
  }
  function deviceEnv() {
    const mq = (q) => !!(window.matchMedia && window.matchMedia(q).matches);
    const sc = window.screen || {};
    const sides = [sc.width, sc.height].filter((x) => x > 0);
    return {
      ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0,
      uaMobile: navigator.userAgentData ? navigator.userAgentData.mobile : undefined,
      coarse: mq("(pointer: coarse)"), fine: mq("(any-pointer: fine)"),
      width: sides.length ? Math.min(...sides) : window.innerWidth || 0, // 画面の短い辺(縦横の向きで変わらない)
    };
  }
  const CAN_EDIT = typeof navigator === "object" && navigator ? isPcEditor(deviceEnv()) : false;

  const MSG = {
    unsupported: "このブラウザでは動画の書き出しができません。Chrome・Edge・Safariの最新版でお試しください。",
    too_big: `動画が大きすぎます。${Math.round(MAX_BYTES / 1024 / 1024 / 1024)}GBまでの動画を選んでください。`,
    too_long: `動画が長すぎます。${MAX_SRC_SEC / 60}分までの動画を選んでください。`,
    not_video: "動画のファイルを選んでください。",
    codec: "この動画の形式は、このブラウザでは読み込めません。iPhoneで撮った動画は、iPhoneの「設定」→「カメラ」→「フォーマット」で「互換性優先」にして撮ると読み込めます。",
    hidden: "画面が切り替わったため、書き出しを止めました。回数は減っていません。画面を開いたまま、もう一度おしてください。",
    failed: "うまく書き出せませんでした。回数は減っていません。動画を短くカットするか、ほかの動画でお試しください。",
    memory: "端末のメモリが足りず、書き出せませんでした。回数は減っていません。動画を短くカットしてお試しください。",
    net: "通信がうまくいきませんでした。電波のよい所でもう一度おしてください。回数は減っていません。",
  };

  const v = { ctx: null, edited: false, file: null, url: null, dur: 0, cut: [0, 0], caps: [], body: "", engine: null, mb: null, busy: false, conv: null, outUrl: null, w: 0, h: 0 };
  const fmt = (t) => (Math.round(t * 10) / 10).toFixed(1);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const r1 = (x) => Math.round(x * 10) / 10;

  // ---- 台本 → 字幕 ----
  const NOT_SPOKEN = /^[（(][^）)]*[）)]$/; // 「(間)」「(画面: …)」だけの行
  function splitScript(body) {
    const out = [];
    for (let line of String(body).split(/\n+/)) {
      line = line.replace(/[（(](画面|間|BGM|SE|効果音|テロップ|カット|映像|字幕)[^）)]*[）)]/g, "").trim();
      if (!line || NOT_SPOKEN.test(line)) continue;
      const sents = line.match(/[^。！？!?]+[。！？!?」』）)]*|[。！？!?]+/g) || [line];
      for (let s of sents) {
        s = s.trim().replace(/。$/, "");
        if (!s) continue;
        while (s.length > CAP_MAX) { // 長い文は読点で分ける。なければ文字数で
          const cut = s.lastIndexOf("、", CAP_MAX - 1);
          const at = cut >= 6 ? cut + 1 : CAP_MAX;
          out.push(s.slice(0, at)); s = s.slice(at).trim();
        }
        if (s) out.push(s);
      }
    }
    return out;
  }
  // カットした範囲に、文字数の比で切れ目なく並べる
  function distribute(texts, a, b) {
    const w = texts.map((t) => Math.max(3, t.replace(/[\s、。「」！？!?]/g, "").length));
    const sum = w.reduce((x, y) => x + y, 0) || 1;
    let t = a;
    return texts.map((text, i) => {
      const s = t; t = i === texts.length - 1 ? b : t + ((b - a) * w[i]) / sum;
      return { text, s: r1(s), e: r1(t) };
    });
  }
  const capAt = (t) => { for (const c of v.caps) if (t >= c.s && t < c.e) return c.text; return ""; };

  // ---- 字幕の描画(プレビューと焼き込みで同じ関数) ----
  const FONT = '"Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
  const NO_HEAD = /^[、。，．・ー」』）)！？!?ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/;
  function wrapAt(g, text, maxW) {
    const lines = []; let cur = "";
    for (const ch of text) {
      if (cur && g.measureText(cur + ch).width > maxW && !NO_HEAD.test(ch)) {
        const k = cur.lastIndexOf("、"); // 読点の後ろで折れるならそこで
        if (k >= cur.length * 0.6 && k < cur.length - 1) { lines.push(cur.slice(0, k + 1)); cur = cur.slice(k + 1) + ch; }
        else { lines.push(cur); cur = ch; }
      } else cur += ch;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  // 行の長さをそろえる(最後の行に1〜2文字だけ残さない)
  function wrap(g, text, maxW) {
    const first = wrapAt(g, text, maxW);
    if (first.length < 2) return first;
    const even = (g.measureText(text).width / first.length) * 1.06;
    const lines = wrapAt(g, text, Math.min(maxW, Math.max(even, maxW * 0.5)));
    return lines.length === first.length ? lines : first;
  }
  function drawCaption(g, W, H, text) {
    if (!text) return;
    const size = Math.round(Math.min(W, H * 0.5625) * 0.06);
    g.save();
    g.font = `900 ${size}px ${FONT}`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    const lines = wrap(g, text, W * 0.84);
    const lh = size * 1.32, bottom = H * 0.76;
    lines.forEach((l, i) => {
      const y = bottom - (lines.length - 1 - i) * lh;
      g.lineWidth = size * 0.2; g.strokeStyle = "#141414"; g.strokeText(l, W / 2, y);
      g.fillStyle = "#ffffff"; g.fillText(l, W / 2, y);
    });
    g.restore();
  }

  // ---- 書き出しの方式を調べる ----
  async function loadMB() {
    if (v.mb) return v.mb;
    v.mb = await import(new URL(MB_URL, document.baseURI).href);
    return v.mb;
  }
  const canMR = () => typeof MediaRecorder === "function" && typeof HTMLCanvasElement.prototype.captureStream === "function";
  async function pickEngine() {
    const force = window.VIDEO_ENGINE; // テスト用の切り替え
    if (force !== "mr" && typeof VideoEncoder === "function" && typeof VideoDecoder === "function") {
      try {
        const MB = await loadMB();
        if (await MB.canEncodeVideo("avc", { width: OUT_SHORT, height: OUT_LONG, bitrate: BITRATE })) return "wc-mp4";
        if (await MB.getFirstEncodableVideoCodec(["vp9", "vp8"], { width: OUT_SHORT, height: OUT_LONG })) return "wc-webm";
      } catch { /* 読み込めなければ次の方式 */ }
    }
    if (canMR() && mrMime()) return "mr";
    return null;
  }
  function mrMime() {
    return ["video/mp4;codecs=avc1.42E028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
      .find((m) => MediaRecorder.isTypeSupported(m)) || null;
  }
  function outSize(dw, dh) {
    const s = Math.min(1, OUT_SHORT / Math.min(dw, dh), OUT_LONG / Math.max(dw, dh));
    return [Math.round((dw * s) / 2) * 2, Math.round((dh * s) / 2) * 2];
  }

  // ---- 画面 ----
  function err(t) { const e = $("vErr"); e.textContent = t || ""; e.hidden = !t; if (t) e.scrollIntoView({ behavior: "smooth", block: "center" }); }
  function remainText() { const n = v.ctx.remaining(); const b = document.createElement("b"); b.textContent = n; $("vRemain").replaceChildren("書き出しのこり ", b, "回"); return n; }
  function showLimit() {
    $("vLimit").hidden = false; $("vPick").hidden = true; $("vEdit").hidden = true; $("vGo").hidden = true;
  }

  // 台本の上の行を2つだけ見せる(長い時は省略)
  function scriptHead() { const l = splitScript(v.body); $("vScript").textContent = l.length ? l.slice(0, 2).join(" / ") + " …" : ""; }
  // body が空なら「動画編集だけ先に始める」: 字幕にする文を手で入れる(台本の貼り付けも可)
  async function open(body) {
    if (!CAN_EDIT) return;
    const manual = !body;
    $("vTextWrap").hidden = !manual;
    v.body = manual ? $("vText").value : body;
    $("vCapsLabel").textContent = manual ? "字幕(上の文から自動で入れました)" : "字幕(台本から自動で入れました)";
    $("video").hidden = false; err("");
    scriptHead();
    if (v.file) { v.caps = distribute(splitScript(v.body), v.cut[0], v.cut[1]); v.edited = false; renderCaps(); drawPreview(true); }
    $("video").scrollIntoView({ behavior: "smooth", block: "start" });
    const left = remainText();
    if (left <= 0) return showLimit();
    if (v.engine === null) {
      v.engine = (await pickEngine()) || "";
      if (!v.engine) { err(MSG.unsupported); $("vPick").hidden = true; }
      if (v.file) checkGo(); // 調べ終わる前に動画を選んでいた場合
    }
  }

  function onPick(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    err("");
    if (f.type && !/^video\//.test(f.type)) return err(MSG.not_video);
    if (f.size > MAX_BYTES) return err(MSG.too_big);
    const pv = $("vPrev");
    if (v.url) URL.revokeObjectURL(v.url);
    v.file = f; v.url = URL.createObjectURL(f);
    pv.onerror = () => { err(MSG.codec); $("vEdit").hidden = true; };
    pv.onloadedmetadata = () => {
      const d = pv.duration;
      if (!isFinite(d) || d <= 0) return err(MSG.codec);
      if (d > MAX_SRC_SEC) { $("vEdit").hidden = true; return err(MSG.too_long); }
      v.dur = r1(d); v.cut = [0, v.dur];
      [v.w, v.h] = outSize(pv.videoWidth, pv.videoHeight);
      v.caps = distribute(splitScript(v.body), 0, v.dur); v.edited = false;
      $("vEdit").hidden = false; $("vResult").hidden = true; $("vGo").hidden = false;
      $("vFileName").textContent = `${f.name}(${fmt(d)}秒・${Math.round(f.size / 1024 / 1024)}MB)`;
      renderCut(); renderCaps(); fitStage(); drawPreview(); checkGo();
    };
    pv.src = v.url; pv.load();
  }

  function fitStage() {
    const pv = $("vPrev"), c = $("vOverlay");
    const ar = pv.videoWidth && pv.videoHeight ? pv.videoWidth / pv.videoHeight : 9 / 16;
    $("vStage").style.setProperty("--ar", String(ar));
    const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  }
  let lastCap = null;
  function drawPreview(force) {
    const pv = $("vPrev"), c = $("vOverlay"), t = pv.currentTime;
    const text = capAt(t);
    $("vTime").textContent = `${fmt(t)} / ${fmt(v.dur)}秒`;
    document.querySelectorAll("#vCaps li").forEach((li, i) => li.classList.toggle("now", v.caps[i] && t >= v.caps[i].s && t < v.caps[i].e));
    if (text === lastCap && !force) return;
    lastCap = text;
    const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height);
    drawCaption(g, c.width, c.height, text);
  }
  let stopAt = null, raf = 0;
  function tick() {
    const pv = $("vPrev");
    if (stopAt !== null && pv.currentTime >= stopAt) { pv.pause(); pv.currentTime = stopAt; stopAt = null; }
    drawPreview();
    if (!pv.paused) raf = requestAnimationFrame(tick);
  }
  function playRange(a, b) {
    const pv = $("vPrev");
    pv.currentTime = a; stopAt = b;
    pv.play().catch(() => {});
  }

  // カット(頭と終わり)
  function stepper(label, val, onSet, extra) {
    const row = document.createElement("div"); row.className = "vt";
    const l = document.createElement("span"); l.textContent = label;
    const minus = document.createElement("button"); minus.type = "button"; minus.className = "vs"; minus.textContent = "−0.1"; minus.setAttribute("aria-label", `${label}を0.1秒早く`);
    const inp = document.createElement("input"); inp.type = "number"; inp.step = "0.1"; inp.min = "0"; inp.inputMode = "decimal"; inp.value = fmt(val); inp.setAttribute("aria-label", `${label}(秒)`);
    const plus = document.createElement("button"); plus.type = "button"; plus.className = "vs"; plus.textContent = "+0.1"; plus.setAttribute("aria-label", `${label}を0.1秒遅く`);
    minus.addEventListener("click", () => onSet(r1(parseFloat(inp.value) - 0.1)));
    plus.addEventListener("click", () => onSet(r1(parseFloat(inp.value) + 0.1)));
    inp.addEventListener("change", () => { const x = parseFloat(inp.value); onSet(isFinite(x) ? r1(x) : val); });
    row.append(l, minus, inp, plus);
    if (extra) row.append(extra);
    return row;
  }
  function nowBtn(onSet) {
    const b = document.createElement("button"); b.type = "button"; b.className = "vs now"; b.textContent = "いまの位置";
    b.addEventListener("click", () => onSet(r1($("vPrev").currentTime)));
    return b;
  }
  function renderCut() {
    const box = $("vCut"); box.innerHTML = "";
    const setA = (x) => { v.cut[0] = clamp(x, 0, r1(v.cut[1] - 0.5)); afterCut(); seek(v.cut[0]); };
    const setB = (x) => { v.cut[1] = clamp(x, r1(v.cut[0] + 0.5), v.dur); afterCut(); seek(Math.max(v.cut[0], v.cut[1] - 1)); };
    box.append(stepper("開始", v.cut[0], setA, nowBtn(setA)), stepper("終了", v.cut[1], setB, nowBtn(setB)));
    $("vCutLen").textContent = `${fmt(v.cut[1] - v.cut[0])}秒になります`;
  }
  // 字幕の時間を手で直すまでは、カットに合わせて自動で並べ直す
  function afterCut() {
    renderCut(); checkGo();
    if (!v.edited) { v.caps = distribute(splitScript(v.body), v.cut[0], v.cut[1]); renderCaps(); }
  }
  function seek(t) { const pv = $("vPrev"); pv.pause(); stopAt = null; pv.currentTime = t; }

  function renderCaps() {
    const box = $("vCaps"); box.innerHTML = "";
    v.caps.forEach((c, i) => {
      const li = document.createElement("li");
      const txt = document.createElement("input"); txt.type = "text"; txt.className = "vtext"; txt.value = c.text; txt.maxLength = 60; txt.setAttribute("aria-label", `字幕${i + 1}の文字`);
      txt.addEventListener("input", () => { c.text = txt.value; drawPreview(true); });
      const setS = (x) => { v.edited = true; c.s = clamp(x, 0, r1(c.e - 0.1)); renderCaps(); seek(c.s); drawPreview(true); };
      const setE = (x) => { v.edited = true; c.e = clamp(x, r1(c.s + 0.1), v.dur); renderCaps(); seek(Math.max(c.s, r1(c.e - 0.1))); drawPreview(true); };
      const play = document.createElement("button"); play.type = "button"; play.className = "vs play"; play.textContent = "再生";
      play.setAttribute("aria-label", `字幕${i + 1}を再生`);
      play.addEventListener("click", () => playRange(c.s, c.e));
      const head = document.createElement("div"); head.className = "vcap-head";
      const n = document.createElement("span"); n.className = "vn"; n.textContent = String(i + 1);
      head.append(n, txt);
      li.append(head, stepper("開始", c.s, setS), stepper("終了", c.e, setE, play));
      box.appendChild(li);
    });
  }

  function checkGo() {
    const len = v.cut[1] - v.cut[0];
    const over = len > MAX_OUT_SEC;
    $("vGo").disabled = v.busy || !v.file || over || !v.engine;
    $("vNeed").textContent = over ? `書き出せるのは${MAX_OUT_SEC}秒までです。カットで短くしてください` : "";
  }

  // ---- 書き出し ----
  function progress(p) {
    const pct = Math.floor(clamp(p, 0, 1) * 100);
    $("vBar").style.width = pct + "%"; const pb = document.createElement("b"); pb.textContent = pct + "%"; $("vPct").replaceChildren("書き出し中 ", pb);
  }
  async function exportWC(webm) {
    const MB = await loadMB();
    const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(v.file) });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !(await vt.canDecode())) throw Object.assign(new Error("codec"), { code: "codec" });
    const [W, H] = outSize(vt.displayWidth, vt.displayHeight);
    const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
    const g = canvas.getContext("2d");
    const a = v.cut[0];
    let fps = 30;
    try { const st = await vt.computePacketStats(60); if (st.averagePacketRate > 0) fps = st.averagePacketRate; } catch {}
    const format = webm ? new MB.WebMOutputFormat() : new MB.Mp4OutputFormat({ fastStart: "in-memory" });
    const output = new MB.Output({ format, target: new MB.BufferTarget() });
    const conv = await MB.Conversion.init({
      input, output, showWarnings: false,
      trim: { start: v.cut[0], end: v.cut[1] },
      video: {
        width: W, height: H, fit: "contain", allowTransformationMetadata: false, forceTranscode: true,
        codec: webm ? undefined : "avc", bitrate: BITRATE, frameRate: fps > 31 ? 30 : undefined,
        processedWidth: W, processedHeight: H,
        process: (sample) => {
          sample.draw(g, 0, 0, W, H);
          drawCaption(g, W, H, capAt(sample.timestamp + a));
          return canvas;
        },
      },
      audio: webm ? { codec: "opus" } : {},
    });
    if (!conv.isValid) throw Object.assign(new Error("codec"), { code: "codec" });
    const hasAudio = !!(await input.getPrimaryAudioTrack());
    if (hasAudio && conv.discardedTracks.some((d) => d.track.type === "audio")) throw Object.assign(new Error("audio"), { code: "audio" });
    v.conv = conv;
    conv.onProgress = (p) => progress(p);
    await conv.execute();
    v.conv = null;
    const mime = webm ? "video/webm" : "video/mp4";
    return { blob: new Blob([output.target.buffer], { type: mime }), ext: webm ? "webm" : "mp4" };
  }

  // WebCodecs が無い端末: 見えないところで再生しながら canvas に描いて録画する(実時間かかる)
  let mrPrep = null;
  function startMR() { // ボタンを押した流れの中で一度再生して止める(Safari の自動再生制限のため)
    const el = document.createElement("video");
    el.playsInline = true; el.preload = "auto"; el.src = v.url;
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = AC ? new AC() : null;
    const unlock = el.play().then(() => el.pause(), () => {});
    mrPrep = { el, ac, unlock };
  }
  function exportMR() {
    return new Promise((resolve, reject) => {
      const { el, ac, unlock } = mrPrep; mrPrep = null;
      const mime = mrMime();
      const canvas = document.createElement("canvas"); canvas.width = v.w; canvas.height = v.h;
      const g = canvas.getContext("2d");
      const stream = canvas.captureStream(30);
      if (ac) {
        try {
          const src = ac.createMediaElementSource(el), dst = ac.createMediaStreamDestination();
          src.connect(dst); dst.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          ac.resume();
        } catch { /* 音が取れない端末は映像だけ */ }
      }
      const chunks = []; let rec = null, done = false;
      const a = v.cut[0], b = v.cut[1];
      const finish = (e) => {
        if (done) return; done = true;
        el.pause(); if (ac) ac.close().catch(() => {});
        document.removeEventListener("visibilitychange", onHide);
        if (e) { try { if (rec && rec.state !== "inactive") rec.stop(); } catch {} return reject(e); }
        rec.onstop = () => resolve({ blob: new Blob(chunks, { type: mime.split(";")[0] }), ext: /mp4/.test(mime) ? "mp4" : "webm" });
        rec.stop();
      };
      const onHide = () => { if (document.hidden) finish(Object.assign(new Error("hidden"), { code: "hidden" })); };
      document.addEventListener("visibilitychange", onHide);
      v.conv = { cancel: () => finish(Object.assign(new Error("cancel"), { code: "cancel" })) };
      let lastT = -1, lastMove = performance.now();
      const draw = () => {
        if (done) return;
        const t = el.currentTime;
        if (t !== lastT) { lastT = t; lastMove = performance.now(); }
        else if (performance.now() - lastMove > 8000) return finish(new Error("stall")); // 再生が進まない端末
        g.drawImage(el, 0, 0, v.w, v.h);
        drawCaption(g, v.w, v.h, capAt(t));
        progress((t - a) / (b - a));
        if (t >= b - 0.12 || el.ended) { el.pause(); return finish(); } // 録画の止まりが少し遅れる分だけ早めに止める
        requestAnimationFrame(draw);
      };
      const begin = () => {
        rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: BITRATE });
        rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
        rec.onerror = () => finish(new Error("rec"));
        rec.start(1000);
        draw();
      };
      el.onerror = () => finish(Object.assign(new Error("codec"), { code: "codec" }));
      // 開始位置まで移動し終えてから録画を始める(移動中の黒い画面を入れない)
      const go = async () => {
        await unlock;
        el.pause();
        await new Promise((r) => { el.addEventListener("seeked", r, { once: true }); el.currentTime = a; });
        g.drawImage(el, 0, 0, v.w, v.h); drawCaption(g, v.w, v.h, capAt(a));
        el.play().then(begin, () => finish(new Error("play")));
      };
      if (el.readyState >= 2) go(); else el.addEventListener("loadeddata", go, { once: true });
    });
  }

  async function onGo() {
    if (v.busy || !v.file) return;
    err("");
    if (v.ctx.remaining() <= 0) return showLimit();
    const engine = v.engine;
    if (engine === "mr") startMR();
    v.busy = true; checkGo();
    $("vPrev").pause();
    $("vWork").hidden = false; $("vResult").hidden = true; $("vEdit").classList.add("busy");
    progress(0);
    const t0 = performance.now();
    let res;
    try {
      try { await document.fonts.load(`900 40px ${FONT}`, v.caps.map((c) => c.text).join("")); } catch {}
      if (engine === "mr") res = await exportMR();
      else {
        try { res = await exportWC(engine === "wc-webm"); }
        catch (e) {
          // 音声だけ扱えない等: 録画方式が使えればそちらで
          if (e.code === "audio" && canMR() && mrMime()) { startMR(); res = await exportMR(); }
          else throw e;
        }
      }
      const ms = Math.round(performance.now() - t0);
      // 書き出せたときだけ回数を使う
      const c = await v.ctx.consume();
      if (!c.ok) {
        if (c.code === "limit_videos") showLimit(); else err(MSG[c.code] || MSG.net);
        return;
      }
      showResult(res, ms, engine);
    } catch (e) {
      if (e && e.code === "cancel") err("");
      else if (e && MSG[e.code]) err(MSG[e.code]);
      else if (e && (e.name === "RangeError" || /memory|allocation/i.test(String(e.message)))) err(MSG.memory);
      else err(MSG.failed);
    } finally {
      v.busy = false; v.conv = null; $("vWork").hidden = true; $("vEdit").classList.remove("busy");
      remainText(); checkGo();
    }
  }

  function showResult(res, ms, engine) {
    if (v.outUrl) URL.revokeObjectURL(v.outUrl);
    v.outUrl = URL.createObjectURL(res.blob);
    const d = new Date(), pad = (n) => String(n).padStart(2, "0");
    const name = `reel-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.${res.ext}`;
    const a = $("vDl"); a.href = v.outUrl; a.download = name;
    $("vOutVideo").src = v.outUrl;
    $("vOutInfo").textContent = `${res.ext.toUpperCase()}・${(res.blob.size / 1024 / 1024).toFixed(1)}MB・${(ms / 1000).toFixed(1)}秒で書き出しました`;
    const box = $("vResult"); box.hidden = false;
    box.dataset.ms = String(ms); box.dataset.engine = engine; box.dataset.bytes = String(res.blob.size); box.dataset.ext = res.ext;
    const file = new File([res.blob], name, { type: res.blob.type });
    const sh = $("vShare");
    sh.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
    sh.onclick = () => navigator.share({ files: [file] }).catch(() => {});
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    if (v.ctx.remaining() <= 0) { $("vGo").hidden = true; $("vNeed").textContent = "書き出しの上限に達しました"; }
  }

  function init(ctx) {
    v.ctx = ctx;
    $("vFile").addEventListener("change", onPick);
    $("vGo").addEventListener("click", onGo);
    $("vCancel").addEventListener("click", () => { if (v.conv) v.conv.cancel(); });
    $("vRedo").addEventListener("click", () => { v.edited = false; v.caps = distribute(splitScript(v.body), v.cut[0], v.cut[1]); renderCaps(); drawPreview(true); });
    $("vClose").addEventListener("click", () => { $("vPrev").pause(); $("video").hidden = true; });
    $("vText").addEventListener("input", () => {
      v.body = $("vText").value; scriptHead();
      if (v.file && !v.edited) { v.caps = distribute(splitScript(v.body), v.cut[0], v.cut[1]); renderCaps(); drawPreview(true); }
    });
    const pv = $("vPrev");
    pv.addEventListener("play", () => { if (pv.currentTime < v.cut[0] || pv.currentTime >= v.cut[1] - 0.05) pv.currentTime = v.cut[0]; if (stopAt === null) stopAt = v.cut[1]; cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); });
    pv.addEventListener("seeked", () => drawPreview(true));
    pv.addEventListener("pause", () => drawPreview(true));
    window.addEventListener("resize", () => { if (v.file) { fitStage(); drawPreview(true); } });
  }

  window.VIDEO = { init, open, splitScript, distribute, isPcEditor, deviceEnv, canEdit: CAN_EDIT, LIMITS: { MAX_BYTES, MAX_SRC_SEC, MAX_OUT_SEC } };
})();
