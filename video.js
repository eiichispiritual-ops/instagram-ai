// 動画に字幕を入れて書き出す。動画と音声は端末の中だけで処理し、どこにも送らない(送るのは字幕の文だけ=字幕の自動整形)
// 書き出しは WebCodecs(同梱の Mediabunny)で mp4。WebCodecs が無い端末は canvas+MediaRecorder(実時間)
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  // 上限は実測で決めた値。書き出した動画は書き終わるまでメモリに置くため、長さに比例してメモリが増える
  // (Chrome で 1秒あたり約3.4MB、Safari で約5.5MB)。元の動画は少しずつ読むので、大きさ(4K 136MB・10分 425MB で確認)はメモリにほぼ効かない
  const MB = 1024 * 1024;
  const MAX_BYTES = 1024 * MB; // 選べる動画の大きさ
  const MAX_SRC_SEC = 10 * 60; // 選べる動画の長さ
  const MAX_OUT_SEC = 180; // 書き出せる長さ(カット後)
  const OUT_LONG = 1920, OUT_SHORT = 1080, BITRATE = 6e6;
  const CAP_MAX = 28; // 字幕1枚の最大文字数
  const MB_URL = "vendor/mediabunny/mediabunny.min.mjs";
  const JOB = "app:v1:vjob"; // 書き出し中の控え(タブが落ちたときに次回伝える)

  // 動画編集はパソコンだけで出す。スマホ・タブレットは台本のコピーまで。PC かどうかの判定はこの関数だけ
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
    too_big: `動画が大きすぎます。${Math.round(MAX_BYTES / 1024 / MB)}GBまでの動画を選んでください。`,
    too_long: `動画が長すぎます。${MAX_SRC_SEC / 60}分までの動画を選んでください。`,
    not_video: "動画のファイルを選んでください。",
    codec: "この動画の形式は、このブラウザでは読み込めません。iPhoneで撮った動画は、iPhoneの「設定」→「カメラ」→「フォーマット」で「互換性優先」にして撮ると読み込めます。",
    hdr: "HDRで撮った動画は、書き出すと色が薄く変わることがあります。気になるときは、iPhoneの「設定」→「カメラ」→「ビデオ撮影」で「HDRビデオ」をオフにして撮ってください。",
    hidden: "画面が切り替わったため、書き出しを止めました。回数は減っていません。画面を開いたまま、もういちど押してください。",
    failed: "うまく書き出せませんでした。回数は減っていません。動画を短くカットするか、ほかの動画でお試しください。",
    memory: "端末のメモリが足りず、書き出せませんでした。回数は減っていません。動画を短くカットしてお試しください。",
    crashed: "前回は書き出しの途中で止まりました(端末のメモリが足りなかった可能性があります)。回数は減っていません。動画を短くカットして、もういちどお試しください。",
    webm: "このブラウザでは、Instagramに上げられる形式(mp4)で書き出せません。Chrome・Edge・Safariでお試しください。",
    net: "通信がうまくいきませんでした。電波のよい所でもういちど押してください。回数は減っていません。",
    closed: "このリンクは終了しました。",
  };

  const v = { ctx: null, edited: false, file: null, url: null, dur: 0, cut: [0, 0], caps: [], items: [], body: "", engine: null, mb: null, busy: false, conv: null, outUrl: null, w: 0, h: 0, assistKey: null, assistItems: null, assistSeq: 0, restore: null };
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
  const localItems = (body) => splitScript(body).map((text) => ({ text }));
  // カットした範囲に、重み(字幕補助の秒数の提案。無ければ文字数)の比で切れ目なく並べる
  function distribute(items, a, b) {
    items = items.map((x) => (typeof x === "string" ? { text: x } : x));
    const w = items.map((x) => (x.w > 0 ? x.w : Math.max(3, x.text.replace(/[\s、。「」！？!?]/g, "").length)));
    const sum = w.reduce((x, y) => x + y, 0) || 1;
    let t = a;
    return items.map((x, i) => {
      const s = t; t = i === items.length - 1 ? b : t + ((b - a) * w[i]) / sum;
      return { text: x.text, lines: x.lines || null, em: x.em || "", s: r1(s), e: r1(t) };
    });
  }
  const capAt = (t) => { for (const c of v.caps) if (t >= c.s && t < c.e) return c; return null; };

  // ---- 字幕の描画(プレビューと焼き込みで同じ関数) ----
  const FONT = '"Noto Sans JP", "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
  const NO_HEAD = /^[、。，．・ー」』）)！？!?ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/;
  const SEG = typeof Intl === "object" && Intl.Segmenter ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
  // 語の切れ目で分ける。助詞など(ひらがな1〜2文字)と行頭に来てはいけない文字は前の語に付ける
  function words(text) {
    const raw = SEG ? [...SEG.segment(text)].map((x) => x.segment) : [...text];
    const out = [];
    for (const w of raw) {
      if (out.length && (NO_HEAD.test(w) || /^[ぁ-ん]{1,2}$/.test(w))) out[out.length - 1] += w;
      else out.push(w);
    }
    return out;
  }
  function wrapAt(g, text, maxW) {
    const lines = []; let cur = "";
    for (const w of words(text)) {
      if (cur && g.measureText(cur + w).width > maxW) { lines.push(cur); cur = ""; }
      if (g.measureText(w).width > maxW) { // 1語で幅を超えるときだけ文字で折る
        for (const ch of w) {
          if (cur && g.measureText(cur + ch).width > maxW && !NO_HEAD.test(ch)) { lines.push(cur); cur = ch; } else cur += ch;
        }
      } else cur += w;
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
  function drawCaption(g, W, H, cap) {
    if (!cap || !cap.text) return;
    const size = Math.round(Math.min(W, H * 0.5625) * 0.06);
    g.save();
    g.font = `900 ${size}px ${FONT}`;
    g.textAlign = "left"; g.textBaseline = "middle"; g.lineJoin = "round";
    const maxW = W * 0.84;
    // 字幕補助の改行が幅に収まればそれを使い、収まらなければ端末で折り直す
    const lines = cap.lines && cap.lines.join("") === cap.text && cap.lines.every((l) => g.measureText(l).width <= maxW) ? cap.lines : wrap(g, cap.text, maxW);
    const lh = size * 1.32, bottom = H * 0.76;
    let rest = cap.em || ""; // 強調語(1枚に1語)は黄色で塗る
    lines.forEach((l, i) => {
      const y = bottom - (lines.length - 1 - i) * lh;
      const x0 = W / 2 - g.measureText(l).width / 2;
      g.lineWidth = size * 0.2; g.strokeStyle = "#141414"; g.strokeText(l, x0, y);
      const k = rest ? l.indexOf(rest) : -1;
      const parts = k >= 0 ? [[l.slice(0, k), "#ffffff"], [rest, "#FFD400"], [l.slice(k + rest.length), "#ffffff"]] : [[l, "#ffffff"]];
      if (k >= 0) rest = "";
      let x = x0;
      for (const [s, c] of parts) { if (!s) continue; g.fillStyle = c; g.fillText(s, x, y); x += g.measureText(s).width; }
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
  // mp4 で書き出せない(webm になる)方式か。Instagram は webm を受け付けないため、回数を使う前に止める
  const webmOnly = (engine) => engine === "wc-webm" || (engine === "mr" && !/mp4/.test(mrMime() || ""));
  function outSize(dw, dh) {
    const s = Math.min(1, OUT_SHORT / Math.min(dw, dh), OUT_LONG / Math.max(dw, dh));
    return [Math.round((dw * s) / 2) * 2, Math.round((dh * s) / 2) * 2];
  }

  // ---- 画面 ----
  function err(t) { const e = $("vErr"); e.textContent = t || ""; e.hidden = !t; if (t) e.scrollIntoView({ behavior: "smooth", block: "center" }); }
  function remainText() { const n = v.ctx.remaining(); const b = document.createElement("b"); b.textContent = n; $("vRemain").replaceChildren("書き出しのこり ", b, "回"); return n; }
  function showLimit() {
    $("vLimit").hidden = false; $("vPick").hidden = true; $("vEdit").hidden = true; $("vGo").hidden = true; syncBar();
  }
  // 固定バーの「字幕入りで書き出す」は本文のボタンと同じ状態にする
  function syncBar() { const b = $("barExport"); if (!b) return; b.disabled = $("vGo").disabled; b.classList.toggle("off", $("vGo").hidden || $("vGo").disabled); }

  // 台本の上の行を2つだけ見せる(長い時は省略)
  function scriptHead() { const l = splitScript(v.body); $("vScript").textContent = l.length ? l.slice(0, 2).join(" / ") + " …" : ""; }
  function loadJob() { try { return JSON.parse(localStorage.getItem(JOB)); } catch { return null; } }
  function clearJob() { try { localStorage.removeItem(JOB); } catch {} }
  // body が空なら「動画編集だけ先に始める」: 字幕にする文を手で入れる(台本の貼り付けも可)
  async function open(body) {
    if (!CAN_EDIT) return;
    const manual = !body;
    $("vTextWrap").hidden = !manual;
    v.body = manual ? $("vText").value : body;
    $("vCapsLabel").textContent = manual ? "字幕(上の文から自動で入れました)" : "字幕(台本から自動で入れました)";
    $("video").hidden = false; err("");
    if (v.ctx.onToggle) v.ctx.onToggle(true);
    scriptHead();
    v.items = localItems(v.body); v.assistKey = null;
    if (v.file) { v.caps = distribute(v.items, v.cut[0], v.cut[1]); v.edited = false; renderCaps(); drawPreview(true); assist(); }
    $("video").scrollIntoView({ behavior: "smooth", block: "start" });
    // 前回の書き出しの途中でタブが落ちていたら伝え、字幕を戻せるようにしておく
    const job = loadJob();
    if (job) { clearJob(); err(MSG.crashed); v.restore = job; }
    const left = remainText();
    if (left <= 0) return showLimit();
    if (v.engine === null) {
      v.engine = (await pickEngine()) || "";
      if (!v.engine) { err(MSG.unsupported); $("vPick").hidden = true; }
      else if (webmOnly(v.engine)) err(MSG.webm);
      if (v.file) checkGo(); // 調べ終わる前に動画を選んでいた場合
    }
    syncBar();
  }
  function close() {
    if ($("video").hidden) return;
    $("vPrev").pause(); $("video").hidden = true;
    if (v.ctx && v.ctx.onToggle) v.ctx.onToggle(false);
  }

  // HEVC(読めない)・HDR(色が変わる)を、編集を始める前に調べる
  async function inspect(file) {
    if (typeof VideoDecoder !== "function") return { ok: true };
    try {
      const MB = await loadMB();
      const input = new MB.Input({ formats: MB.ALL_FORMATS, source: new MB.BlobSource(file) });
      const vt = await input.getPrimaryVideoTrack();
      if (!vt) return { ok: false, msg: MSG.codec };
      if (!(await vt.canDecode())) return { ok: false, msg: MSG.codec };
      let hdr = false; try { hdr = !!(await vt.hasHighDynamicRange()); } catch {}
      return { ok: true, hdr, codec: vt.codec };
    } catch { return { ok: true }; } // 調べられないときは再生できるかどうかに任せる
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
    pv.onerror = () => { err(MSG.codec); $("vEdit").hidden = true; $("vGo").hidden = true; syncBar(); };
    pv.onloadedmetadata = async () => {
      const d = pv.duration;
      if (!isFinite(d) || d <= 0) return err(MSG.codec);
      if (d > MAX_SRC_SEC) { $("vEdit").hidden = true; $("vGo").hidden = true; syncBar(); return err(MSG.too_long); }
      const ins = await inspect(f);
      if (!ins.ok) { $("vEdit").hidden = true; $("vGo").hidden = true; syncBar(); return err(ins.msg); }
      v.dur = r1(d); v.cut = [0, Math.min(v.dur, MAX_OUT_SEC)];
      [v.w, v.h] = outSize(pv.videoWidth, pv.videoHeight);
      v.items = localItems(v.body);
      v.caps = distribute(v.items, v.cut[0], v.cut[1]); v.edited = false;
      // 前回落ちた書き出しの字幕を戻す(同じ文のときだけ)
      if (v.restore && v.restore.body === v.body && Array.isArray(v.restore.caps)) {
        v.caps = v.restore.caps.map((c) => ({ text: String(c.text), lines: null, em: c.em || "", s: r1(+c.s), e: r1(+c.e) })).filter((c) => c.e <= v.dur);
        v.cut = [clamp(+v.restore.cut[0], 0, v.dur), clamp(+v.restore.cut[1], 0, v.dur)]; v.edited = true;
      }
      v.restore = null;
      $("vEdit").hidden = false; $("vResult").hidden = true; $("vGo").hidden = false;
      $("vFileName").textContent = `${f.name}(${fmt(d)}秒・${Math.round(f.size / MB)}MB)`;
      if (ins.hdr) err(MSG.hdr);
      renderCut(); renderCaps(); fitStage(); drawPreview(); checkGo();
      assist();
    };
    pv.src = v.url; pv.load();
  }

  // 字幕補助(サーバ経由)。字幕の文と長さだけを送る。結果が来なければ端末の区切りのまま(案内は出さない)
  async function assist(force) {
    if (!v.file || !v.ctx.captions || v.edited) return;
    const text = v.body.trim(); if (!text) return;
    const len = r1(v.cut[1] - v.cut[0]);
    const key = text + "\n" + len;
    if (v.assistKey === key && v.assistItems && !force) { v.items = v.assistItems; v.caps = distribute(v.items, v.cut[0], v.cut[1]); renderCaps(); drawPreview(true); return; }
    if (v.assistKey === key && !force) return;
    v.assistKey = key; v.assistItems = null;
    const my = ++v.assistSeq;
    $("vAssist").textContent = "字幕の区切りを整えています…";
    let r = null; try { r = await v.ctx.captions(text, len); } catch {}
    if (my !== v.assistSeq) return;
    $("vAssist").textContent = "";
    if (!r || !Array.isArray(r.captions) || !r.captions.length || v.edited) return;
    v.assistItems = r.captions.filter((c) => c && typeof c.text === "string" && c.text).map((c) => ({ text: c.text, w: +c.sec || 0, lines: Array.isArray(c.lines) ? c.lines : null, em: c.emphasis || "" }));
    if (!v.assistItems.length) return;
    v.items = v.assistItems;
    v.caps = distribute(v.items, v.cut[0], v.cut[1]); renderCaps(); drawPreview(true);
  }

  function fitStage() {
    const pv = $("vPrev"), c = $("vOverlay");
    const ar = pv.videoWidth && pv.videoHeight ? pv.videoWidth / pv.videoHeight : 9 / 16;
    $("vStage").style.setProperty("--ar", String(ar));
    const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  }
  let lastCap;
  function drawPreview(force) {
    const pv = $("vPrev"), c = $("vOverlay"), t = pv.currentTime;
    const cap = capAt(t);
    $("vTime").textContent = `${fmt(t)} / ${fmt(v.dur)}秒`;
    document.querySelectorAll("#vCaps li").forEach((li, i) => li.classList.toggle("now", v.caps[i] && t >= v.caps[i].s && t < v.caps[i].e));
    if (cap === lastCap && !force) return;
    lastCap = cap;
    const g = c.getContext("2d"); g.clearRect(0, 0, c.width, c.height);
    drawCaption(g, c.width, c.height, cap);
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
    if (!v.edited) { v.caps = distribute(v.items, v.cut[0], v.cut[1]); renderCaps(); }
  }
  function seek(t) { const pv = $("vPrev"); pv.pause(); stopAt = null; pv.currentTime = t; }

  // 字幕の一覧: 1枚1段(番号・文・再生と開始の時間)。終わりは次の字幕の開始と同じ(「くわしく直す」で個別に)
  function setStart(i, x) {
    const c = v.caps[i], prev = v.caps[i - 1];
    v.edited = true;
    c.s = clamp(x, prev ? r1(prev.s + 0.1) : 0, r1(c.e - 0.1));
    if (prev) prev.e = c.s;
  }
  function setEnd(i, x) {
    const c = v.caps[i], next = v.caps[i + 1];
    v.edited = true;
    c.e = clamp(x, r1(c.s + 0.1), next ? r1(next.e - 0.1) : v.dur);
    if (next) next.s = c.e;
  }
  function renderCaps() {
    const box = $("vCaps"); box.innerHTML = "";
    v.caps.forEach((c, i) => {
      const li = document.createElement("li");
      const txt = document.createElement("input"); txt.type = "text"; txt.className = "vtext"; txt.value = c.text; txt.maxLength = 60; txt.setAttribute("aria-label", `字幕${i + 1}の文字`);
      txt.addEventListener("input", () => { c.text = txt.value; c.lines = null; if (c.em && !c.text.includes(c.em)) c.em = ""; drawPreview(true); });
      const play = document.createElement("button"); play.type = "button"; play.className = "vs play"; play.textContent = "再生";
      play.setAttribute("aria-label", `字幕${i + 1}を再生`);
      play.addEventListener("click", () => playRange(c.s, c.e));
      const head = document.createElement("div"); head.className = "vcap-head";
      const n = document.createElement("span"); n.className = "vn"; n.textContent = String(i + 1);
      head.append(n, txt);
      const sRow = stepper("開始", c.s, (x) => { setStart(i, x); renderCaps(); seek(v.caps[i].s); drawPreview(true); }, play);
      const eRow = stepper("終了", c.e, (x) => { setEnd(i, x); renderCaps(); seek(Math.max(v.caps[i].s, r1(v.caps[i].e - 0.1))); drawPreview(true); });
      eRow.classList.add("vend");
      li.append(head, sRow, eRow);
      box.appendChild(li);
    });
  }
  // 再生しながら押す: いま出ている字幕の次の字幕を、いまの位置から始める
  function tap() {
    const t = r1($("vPrev").currentTime);
    let i = v.caps.findIndex((c) => t >= c.s && t < c.e);
    if (i < 0 || i >= v.caps.length - 1) return;
    if (t - v.caps[i].s < 0.1) return;
    setStart(i + 1, t); renderCaps(); drawPreview(true);
  }

  function checkGo() {
    const len = v.cut[1] - v.cut[0];
    const over = len > MAX_OUT_SEC, left = v.ctx.remaining(), webm = webmOnly(v.engine);
    $("vGo").hidden = !v.file || left <= 0 || $("vEdit").hidden;
    $("vGo").disabled = v.busy || !v.file || over || !v.engine || webm;
    $("vNeed").textContent = left <= 0 ? "書き出しの回数はすべて使いました。できた動画は下から保存できます。"
      : over ? `書き出せるのは${MAX_OUT_SEC}秒までです。カットで短くしてください`
      : webm ? MSG.webm : "";
    syncBar();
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
    if (v.stopReq) conv.cancel(); // 準備中に画面を離れていた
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
        if (e) { try { if (rec && rec.state !== "inactive") rec.stop(); } catch {} return reject(e); }
        rec.onstop = () => resolve({ blob: new Blob(chunks, { type: mime.split(";")[0] }), ext: /mp4/.test(mime) ? "mp4" : "webm" });
        rec.stop();
      };
      v.conv = { cancel: (code) => finish(Object.assign(new Error(code || "cancel"), { code: code || "cancel" })) };
      if (v.stopReq) return v.conv.cancel("hidden");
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
    if (v.busy || !v.file || $("vGo").disabled) return;
    err("");
    if (v.ctx.remaining() <= 0) return showLimit();
    const engine = v.engine;
    if (engine === "mr") startMR();
    v.busy = true; checkGo();
    $("vPrev").pause();
    $("vWork").hidden = false; $("vResult").hidden = true; $("vEdit").classList.add("busy");
    progress(0);
    // 画面を離れたら(どの方式でも)止める。書き出し中は画面の消灯を防ぐ
    // (書き出しの準備中に離れた場合も、準備ができた所で止める)
    let hidden = false, lock = null;
    v.stopReq = false;
    const onHide = () => { if (!document.hidden) return; hidden = true; v.stopReq = true; if (v.conv) { try { v.conv.cancel("hidden"); } catch {} } };
    document.addEventListener("visibilitychange", onHide);
    try { if (navigator.wakeLock) lock = await navigator.wakeLock.request("screen"); } catch {}
    // タブごと落ちたときに次回伝えるための控え(字幕とカット)。書き終われば消す
    try { localStorage.setItem(JOB, JSON.stringify({ at: Date.now(), body: v.body, cut: v.cut, caps: v.caps.map((c) => ({ text: c.text, em: c.em, s: c.s, e: c.e })) })); } catch {}
    const t0 = performance.now();
    let res;
    try {
      try { await document.fonts.load(`900 40px ${FONT}`, v.caps.map((c) => c.text).join("")); } catch {}
      if (engine === "mr") res = await exportMR();
      else {
        try { res = await exportWC(engine === "wc-webm"); }
        catch (e) {
          // 音声だけ扱えない等: 録画方式が使えればそちらで
          if (e.code === "audio" && canMR() && mrMime() && !hidden) { startMR(); res = await exportMR(); }
          else throw e;
        }
      }
      if (hidden) throw Object.assign(new Error("hidden"), { code: "hidden" });
      const ms = Math.round(performance.now() - t0);
      // 書き出せたときだけ回数を使う
      const c = await v.ctx.consume();
      if (!c.ok) {
        if (c.code === "limit_videos") showLimit(); else err(MSG[c.code] || MSG.net);
        return;
      }
      showResult(res, ms, engine);
    } catch (e) {
      if (hidden || (e && e.code === "hidden")) err(MSG.hidden);
      else if (e && e.code === "cancel") err("");
      else if (e && MSG[e.code]) err(MSG[e.code]);
      else if (e && (e.name === "RangeError" || /memory|allocation/i.test(String(e.message)))) err(MSG.memory);
      else err(MSG.failed);
    } finally {
      clearJob();
      document.removeEventListener("visibilitychange", onHide);
      v.stopReq = false;
      if (lock) lock.release().catch(() => {});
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
    $("vOutInfo").textContent = `${res.ext.toUpperCase()}・${(res.blob.size / MB).toFixed(1)}MB・${(ms / 1000).toFixed(1)}秒で書き出しました`;
    const box = $("vResult"); box.hidden = false;
    box.dataset.ms = String(ms); box.dataset.engine = engine; box.dataset.bytes = String(res.blob.size); box.dataset.ext = res.ext;
    const file = new File([res.blob], name, { type: res.blob.type });
    const sh = $("vShare");
    sh.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
    sh.onclick = () => navigator.share({ files: [file] }).catch(() => {});
    box.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function init(ctx) {
    v.ctx = ctx;
    $("vFile").addEventListener("change", onPick);
    $("vGo").addEventListener("click", onGo);
    $("vCancel").addEventListener("click", () => { if (v.conv) v.conv.cancel(); });
    $("vRedo").addEventListener("click", () => { v.edited = false; v.items = v.assistItems && v.assistKey === v.body.trim() + "\n" + r1(v.cut[1] - v.cut[0]) ? v.assistItems : localItems(v.body); v.caps = distribute(v.items, v.cut[0], v.cut[1]); renderCaps(); drawPreview(true); assist(); });
    $("vClose").addEventListener("click", close);
    $("vTap").addEventListener("click", tap);
    $("vFine").addEventListener("change", () => $("vCaps").classList.toggle("fine", $("vFine").checked));
    $("vText").addEventListener("input", () => {
      v.body = $("vText").value; scriptHead();
      if (v.file && !v.edited) { v.items = localItems(v.body); v.assistKey = null; v.caps = distribute(v.items, v.cut[0], v.cut[1]); renderCaps(); drawPreview(true); }
    });
    const pv = $("vPrev");
    pv.addEventListener("play", () => { if (pv.currentTime < v.cut[0] || pv.currentTime >= v.cut[1] - 0.05) pv.currentTime = v.cut[0]; if (stopAt === null) stopAt = v.cut[1]; cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); });
    pv.addEventListener("seeked", () => drawPreview(true));
    pv.addEventListener("pause", () => drawPreview(true));
    window.addEventListener("resize", () => { if (v.file) { fitStage(); drawPreview(true); } });
  }

  window.VIDEO = {
    init, open, close, splitScript, distribute, words, isPcEditor, deviceEnv, canEdit: CAN_EDIT,
    LIMITS: { MAX_BYTES, MAX_SRC_SEC, MAX_OUT_SEC, OUT_LONG, OUT_SHORT, BITRATE },
  };
})();
