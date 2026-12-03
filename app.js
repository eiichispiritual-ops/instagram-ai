(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const token = new URLSearchParams(location.search).get("t");
  const PREFS = "app:v1:prefs";
  const API = ((window.APP_CONFIG && window.APP_CONFIG.API_BASE) || "").replace(/\/+$/, "");
  // デモ版: サーバを呼ばず demo.js のモックで動く(トークン不要)
  const DEMO = !!(window.APP_CONFIG && window.APP_CONFIG.DEMO_MODE && window.DEMO);
  // 作った台本の控え(この端末)。トークンごとに分ける。サーバにも控えがあり、開いたときに合わせて出す
  const SAVED = "app:v1:scripts:" + (DEMO ? "demo" : String(token || "").slice(-8));
  const SAVED_MAX = 10;
  const TYPES_SHOWN = 7; // おまかせ + 6種(2列で端数を出さない)
  // step: いまチャットで何を聞いているか(下の入力欄に書かれた文をどう受け取るかを決める)
  const st = { catalog: null, remaining: { scripts: 0, videos: 0 }, genre: null, type: null, position: null, count: 1, theme: "", target: "", extra: "", hint: "", busy: false, scripts: [], sitekey: null, state: null, pending: null, step: "start" };

  const MSG = {
    busy: "いま作っています。終わるまでお待ちください。",
    gen_failed: "うまく作れませんでした。回数は減っていません。もういちど押してください。",
    bad_turnstile: "もういちど押してください。",
    net: "通信がうまくいきませんでした。電波のよい所でもういちど押してください。作り終わっていれば、同じ台本を受け取れます(回数が2回減ることはありません)。",
    server: "いま混み合っています。回数は減っていません。少し待ってから、もういちど押してください。",
    slow: "時間がかかっているため、待つのをやめました。もういちど押すと、作り終わっていれば同じ台本を受け取れます(回数が2回減ることはありません)。",
  };

  // 上限・受付停止・期限切れの見出しと本文(状態ごとに分ける)。closed=入力も動画編集も止める
  const STATE = {
    limit_scripts: { t: () => (st.limitTotal ? `台本は${st.limitTotal}本ぜんぶ作りました` : "台本はぜんぶ作りました"), m: "作った台本は上に残っています。コピーして使えます。", video: true },
    budget_daily: { t: () => "今日の受付はここまでです", m: () => `明日また使えます。のこり${st.remaining.scripts}本はそのまま残ります。`, video: true },
    budget_total: { t: () => "受付を終了しました", m: "作った台本は上に残っています。", video: false, closed: true },
    expired: { t: () => "このリンクは終了しました", m: "期限を過ぎました。作った台本は上に残っています。", video: false, closed: true },
    killed: { t: () => "受付を終了しました", m: "作った台本は上に残っています。", video: false, closed: true },
    ended: { t: () => "このリンクは終了しました", m: "作った台本は上に残っています。", video: false, closed: true },
  };
  // 開いた時点で閉じていたとき(チャットは出さない)
  const CLOSED = {
    expired: ["このリンクは終了しました", "期限を過ぎました。ご参加ありがとうございました。"],
    killed: ["受付を終了しました", "ご参加ありがとうございました。"],
    ended: ["このリンクは終了しました", "ご参加ありがとうございました。"],
  };
  const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
  const hasHover = () => matchMedia("(hover: hover) and (pointer: fine)").matches;

  // ---- 台本の控え(この端末) ----
  function loadSaved() { try { const a = JSON.parse(localStorage.getItem(SAVED)); return Array.isArray(a) ? a.filter((x) => x && typeof x.body === "string") : []; } catch { return []; } }
  function saveScripts() { try { localStorage.setItem(SAVED, JSON.stringify(st.scripts.slice(0, SAVED_MAX))); } catch {} }
  // サーバの控えと端末の控えを合わせる(同じ本文は1つ。新しい順)
  function mergeScripts(a, b) {
    const seen = new Set(), out = [];
    for (const s of [...a, ...b].sort((x, y) => String(y.at || "").localeCompare(String(x.at || "")))) {
      if (seen.has(s.body)) continue; seen.add(s.body);
      out.push({ label: s.label || "台本", body: s.body, at: s.at || "", batch: s.batch || s.at || "" });
    }
    return out.slice(0, SAVED_MAX);
  }

  function copyCard(s, i, n) {
    const card = document.createElement("article"); card.className = "card";
    const head = document.createElement("div"); head.className = "card-head";
    const num = document.createElement("span"); num.className = "num"; num.textContent = i + 1;
    const lab = document.createElement("span"); lab.className = "card-tag"; lab.textContent = (s.label || "台本").replace(/^\d+本目\s*/, "") || "台本";
    head.append(num, lab);
    const pre = document.createElement("pre"); pre.textContent = s.body;
    const b2 = document.createElement("button"); b2.type = "button"; b2.className = "cp full"; b2.textContent = n > 1 ? `${i + 1}本目をコピー` : "コピー";
    card.append(head, pre, b2);
    return { card, pre, copyBtn: b2 };
  }

  function showClosed(reason, title, msg, offline) {
    const c = CLOSED[reason] || CLOSED.ended;
    $("closedTitle").textContent = title || c[0]; $("closedMsg").textContent = msg || c[1];
    $("reopen").hidden = !offline;
    // 期限切れ・終了でも、この端末に残っている台本はコピーできる
    const saved = loadSaved(), box = $("closedCards"); box.innerHTML = "";
    saved.forEach((s, i) => { const x = copyCard(s, i, saved.length); x.copyBtn.addEventListener("click", () => copy(s.body, x.copyBtn)); box.appendChild(x.card); });
    $("closedKeep").hidden = !saved.length;
    $("app").hidden = true; $("closed").hidden = false; document.title = offline ? "うまく開けませんでした" : "終了しました";
  }
  function showOffline() {
    showClosed("ended", "うまく開けませんでした", "通信の調子がよくないようです。少し待ってから、もういちどお試しください。", true);
  }

  function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } }
  function savePrefs() {
    try { localStorage.setItem(PREFS, JSON.stringify({ genre: st.genre, type: st.type, position: st.position, count: st.count, theme: st.theme, target: st.target })); } catch {}
  }
  const genreOf = (id) => st.catalog.genres.find((g) => g.id === id);
  const typeOf = (id) => st.catalog.types.find((t) => t.id === id);

  // 型ごとの構図サムネ(9:16の画面図)。線は墨(選択中は白)、差し色はピンク1色。固定の図形だけで描く
  const FRAME = '<rect x="1" y="1" width="34" height="46" rx="5"/>';
  const PERSON = '<circle cx="18" cy="16" r="5"/><path d="M9 31c1-6 5-8 9-8s8 2 9 8"/>';
  const SCENE = '<path d="M5 29l8-9 6 6 4-4 8 7"/><circle cx="25" cy="12" r="3"/>';
  const WAVE = '<path class="pl" d="M6 39c2-3 4 3 6 0s4 3 6 0 4 3 6 0 4 3 6 0"/>';
  const LINES = '<rect class="f" x="7" y="11" width="22" height="4" rx="1"/><rect class="p" x="7" y="20" width="16" height="7" rx="1"/><rect class="f" x="7" y="32" width="19" height="4" rx="1"/>';
  const THUMB = { // 型名 → 図
    "おまかせ": '<rect x="6" y="8" width="11" height="14" rx="2"/><rect class="p" x="19" y="8" width="11" height="14" rx="2"/><rect x="6" y="26" width="11" height="14" rx="2"/><rect x="19" y="26" width="11" height="14" rx="2"/>',
    "トーク型": PERSON + '<rect class="p" x="7" y="36" width="22" height="4" rx="2"/>',
    "テロップ強調トーク型": '<circle cx="18" cy="12" r="4"/><path d="M11 24c1-4 4-6 7-6s6 2 7 6"/><rect class="p" x="5" y="28" width="26" height="11" rx="2"/>',
    "本音パーソナル型": '<circle cx="18" cy="17" r="7"/><path d="M6 39c1-8 6-11 12-11s11 3 12 11"/><rect class="p" x="11" y="41" width="14" height="3" rx="1.5"/>',
    "テンポ型": LINES,
    "テキスト型": '<path d="M8 12h20M8 18h20M8 24h14M8 36h18"/><rect class="p" x="7" y="28" width="22" height="4" rx="1"/>',
    "アフレコ型": SCENE + WAVE,
    "画面操作アフレコ型": '<rect x="9" y="7" width="18" height="27" rx="2.5"/><path d="M13 13h10M13 18h7"/><circle class="p" cx="22" cy="25" r="2.5"/>' + WAVE,
    "アフレコ図解型": '<rect x="5" y="9" width="11" height="9" rx="1.5"/><rect x="20" y="9" width="11" height="9" rx="1.5"/><path d="M16 13.5h4"/><rect class="p" x="9" y="22" width="18" height="9" rx="1.5"/>' + WAVE,
    "図解型": '<rect x="5" y="10" width="11" height="10" rx="1.5"/><rect x="20" y="10" width="11" height="10" rx="1.5"/><path d="M16 15h4M18 20v5"/><rect class="p" x="8" y="26" width="20" height="12" rx="1.5"/>',
    "1日ルーティンVlog型": SCENE + '<rect class="p" x="6" y="34" width="12" height="6" rx="1.5"/><path d="M21 37h9"/>',
    "ノウハウ入りVlog型": SCENE + '<rect class="p" x="6" y="34" width="24" height="6" rx="3"/>',
    "仕事のリアルVlog型": '<path d="M7 30h22M10 30l2-10h12l2 10"/><circle cx="18" cy="12" r="4"/><rect class="p" x="6" y="35" width="24" height="5" rx="2.5"/>',
    "暮らし×気づきVlog型": SCENE + '<circle class="p" cx="11" cy="37" r="3"/><path d="M17 37h12"/>',
    "Vlog風アフレコ型": SCENE + '<rect class="p" x="6" y="5" width="16" height="4" rx="1"/>' + WAVE,
    "ランキング型": '<rect class="f" x="7" y="9" width="12" height="6" rx="1"/><rect class="f" x="7" y="19" width="17" height="6" rx="1"/><rect class="p" x="7" y="29" width="22" height="9" rx="1"/>',
    "比較型": '<path d="M18 5v38"/><circle cx="10" cy="20" r="4"/><circle class="p" cx="26" cy="20" r="4"/><path d="M6 33h8M22 33h8"/>',
    "どん底ストーリー型": '<path class="pl" d="M6 36l7-5 5 4 12-21"/><path d="M24 14h6v6"/>',
    "密着ドキュメンタリー型": SCENE + '<circle class="p" cx="9" cy="37" r="2.5"/><path d="M14 37h6"/>',
    "インタビュー型": '<circle cx="11" cy="16" r="4"/><circle cx="25" cy="16" r="4"/><path d="M4 30c1-5 3-7 7-7s6 2 7 7M18 30c1-5 3-7 7-7s6 2 7 7"/><rect class="p" x="7" y="36" width="22" height="4" rx="2"/>',
    "AIノウハウ型": '<rect x="9" y="7" width="18" height="27" rx="2.5"/><rect class="p" x="12" y="11" width="4" height="4" rx="1"/><path d="M19 13h5M12 20h12M12 26h9"/><path d="M8 40h20"/>',
    "AI×インスタ運用型": '<rect x="6" y="9" width="7" height="7" rx="1"/><rect x="15" y="9" width="7" height="7" rx="1"/><rect x="24" y="9" width="7" height="7" rx="1"/><rect x="6" y="18" width="7" height="7" rx="1"/><rect class="p" x="15" y="18" width="7" height="7" rx="1"/><rect x="24" y="18" width="7" height="7" rx="1"/><path d="M7 33h22M7 38h14"/>',
    "添削型": '<path d="M8 12h20M8 19h14M8 26h20"/><path class="pl" d="M7 33l5 5 10-10"/>',
    "寸劇型": '<circle cx="10" cy="20" r="4"/><circle cx="26" cy="20" r="4"/><path d="M4 34c1-5 3-7 6-7s5 2 6 7M20 34c1-5 3-7 6-7s5 2 6 7"/><rect class="p" x="5" y="7" width="12" height="6" rx="3"/>',
    "実はサイン型": '<path d="M8 12h20M8 18h14"/><circle class="p" cx="11" cy="30" r="2.5"/><circle class="p" cx="18" cy="30" r="2.5"/><circle class="p" cx="25" cy="30" r="2.5"/>',
    "言葉・おまじない型": '<rect class="p" x="9" y="18" width="18" height="10" rx="2"/><path d="M14 36h8"/>',
  };
  function thumb(label) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("class", "thumb"); s.setAttribute("viewBox", "0 0 36 48"); s.setAttribute("aria-hidden", "true");
    s.innerHTML = FRAME + (THUMB[label] || LINES);
    return s;
  }
  const BREAK = /(?=アフレコ|トーク型|パーソナル|ストーリー|ドキュメンタリー|インスタ|運用型|ノウハウ|おまじない|サイン型|図解型|Vlog)/g;
  function rule(text) { const p = document.createElement("p"); p.className = "rule"; p.setAttribute("role", "presentation"); p.textContent = text; return p; }

  function chip(label, sub, disabled, onTap, icon) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip";
    if (disabled) b.setAttribute("aria-disabled", "true");
    if (icon) { b.classList.add("ty"); b.appendChild(icon); }
    const s = document.createElement("span"); s.className = "nm"; b.appendChild(s);
    // 型名は語の切れ目でだけ折り返す(「画面操作 / アフレコ型」)
    if (icon) label.replace(BREAK, "|").replace(/([×・])/g, "$1|").split("|").forEach((w, i) => { if (i) s.appendChild(document.createElement("wbr")); s.append(w); });
    else s.textContent = label;
    if (sub) { const m = document.createElement("small"); m.textContent = sub; b.appendChild(m); }
    b.addEventListener("click", () => { if (!disabled && !st.busy) onTap(); });
    return b;
  }

  // 期限の日付(サーバが返した日時を日本時間で表示するだけ。閉じるかどうかはサーバの応答で決める)
  function untilText(iso) {
    const d = new Date(iso); if (!isFinite(d)) return "";
    try { return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric" }).format(d) + "まで"; } catch { return ""; }
  }
  function renderRemain() {
    const rb = document.createElement("b"); rb.textContent = st.remaining.scripts;
    $("remain").replaceChildren("のこり", rb, "本");
  }

  let toastTimer;
  function toast(t) { const e = $("toast"); e.textContent = t; e.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove("show"), 1500); }
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove();
    }
    toast("コピーしました");
    if (btn) {
      const label = btn.dataset.label || (btn.dataset.label = btn.textContent);
      btn.textContent = "コピーしました"; btn.classList.add("done");
      clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = label; btn.classList.remove("done"); }, 1800);
    }
  }

  // ---- チャットの部品 ----
  const log = $("log");
  const art = (sel) => $("art").content.querySelector(sel).cloneNode(true);
  // 最後の発言が見えるように送る。選択肢が長いときは、質問の頭がヘッダーの下に来る所で止める
  function scrollEnd() {
    requestAnimationFrame(() => {
      const msgs = log.querySelectorAll(".msg"), last = msgs[msgs.length - 1], bottom = document.documentElement.scrollHeight - innerHeight;
      const head = last ? last.getBoundingClientRect().top + scrollY - $("app").querySelector(".top").offsetHeight - 12 : bottom;
      window.scrollTo({ top: Math.max(0, Math.min(bottom, head)), behavior: smooth() });
    });
  }
  // アプリの発言。文字列は段落(先頭が "!" なら見出し、"~" なら小さい補足)、要素はそのまま入れる
  function bot(...parts) {
    const m = document.createElement("div"); m.className = "msg bot";
    const av = document.createElement("span"); av.className = "av"; av.appendChild(document.querySelector(".brand .mark").cloneNode(true));
    const b = document.createElement("div"); b.className = "bubble";
    parts.filter(Boolean).forEach((x) => {
      if (typeof x !== "string") return b.appendChild(x);
      const p = document.createElement("p");
      if (x[0] === "!") { p.className = "t"; x = x.slice(1); } else if (x[0] === "~") { p.className = "sub"; x = x.slice(1); }
      p.textContent = x; b.appendChild(p);
    });
    m.append(av, b); log.appendChild(m); scrollEnd();
    return b;
  }
  // 利用者の発言(選択肢を押したとき・入力欄から送ったとき)。出ている選択肢は片付ける
  function me(text) {
    clearChoices();
    const m = document.createElement("div"); m.className = "msg me";
    const b = document.createElement("div"); b.className = "bubble"; b.textContent = text;
    m.appendChild(b); log.appendChild(m); scrollEnd();
  }
  function clearChoices() { log.querySelectorAll(".qr").forEach((e) => e.remove()); }
  // 押せる丸ボタン。{ label, sub, onTap, disabled, soft, wide }
  function pill(o) {
    const b = document.createElement("button"); b.type = "button"; b.className = "pill" + (o.soft ? " soft" : "") + (o.wide ? " wide" : "");
    b.append(o.label);
    if (o.sub) { const s = document.createElement("small"); s.textContent = o.sub; b.appendChild(s); }
    if (o.disabled) b.setAttribute("aria-disabled", "true");
    b.addEventListener("click", () => { if (!o.disabled && !st.busy) o.onTap(); });
    return b;
  }
  function choices(items, cls) {
    clearChoices();
    const box = document.createElement("div"); box.className = "qr" + (cls ? " " + cls : "");
    box.setAttribute("role", "group"); box.setAttribute("aria-label", "選択肢");
    items.filter(Boolean).forEach((o) => box.appendChild(o instanceof Node ? o : pill(o)));
    log.appendChild(box); scrollEnd();
    return box;
  }
  // 下の入力欄: 今の質問に合わせて例文を出す
  function ask(step, placeholder, focus) {
    st.step = step;
    const say = $("say");
    say.placeholder = placeholder || "ここに書いて送る";
    if (focus && hasHover()) say.focus({ preventScroll: true });
  }
  function lockInput(on, note) {
    $("say").disabled = on; syncSend();
    $("composerNote").textContent = note || "選択肢をタップするか、ここに書いて送ってください";
  }
  function syncSend() { $("send").disabled = $("say").disabled || st.busy || !$("say").value.trim(); }
  function growSay() { const e = $("say"); e.style.height = ""; if (e.value) e.style.height = Math.min(e.scrollHeight, 160) + "px"; }

  // ---- 会話の流れ ----
  // 1. 何を作りたいか(台本 / 動画編集)
  function entryCard(kind) {
    const b = document.createElement("button"); b.type = "button"; b.className = "entry-card";
    const a = document.createElement("span"); a.className = "en-art";
    const t = document.createElement("span"); t.className = "en-t";
    const n = document.createElement("span"); n.className = "en-s";
    if (kind === "script") {
      a.appendChild(art(".ill.paper")); t.textContent = "台本作成"; n.append("ジャンルと型を選んで、", document.createElement("wbr"), "台本をつくる");
      b.addEventListener("click", () => { if (!st.busy) { me("台本をつくりたい"); startScript(); } });
    } else {
      // スマホ・タブレットでも押せる。押すと「パソコンから使えます」の案内を出す
      if (window.VIDEO.canEdit) { a.appendChild(art(".ill.phone")); n.append("字幕を入れて、", document.createElement("wbr"), "カットして", document.createElement("wbr"), "書き出す"); }
      else { b.classList.add("off"); a.appendChild(art(".ill.pc")); n.append("パソコンから", document.createElement("wbr"), "使えます"); }
      t.textContent = "動画編集";
      b.addEventListener("click", () => { if (!st.busy) { me("動画を編集したい"); startVideo(); } });
    }
    b.append(a, t, n);
    return b;
  }
  function welcome() {
    const pr = loadPrefs(), g = pr.genre && genreOf(pr.genre), t = g && g.types.includes(pr.type) && typeOf(pr.type);
    let old = null;
    if (st.scripts.length) {
      old = document.createElement("details"); old.className = "older";
      const sm = document.createElement("summary"); sm.textContent = `前に作った台本(${st.scripts.length}本)を見る`;
      const list = document.createElement("div"); list.className = "older-cards";
      st.scripts.forEach((s, i) => list.appendChild(scriptCard(s, i, st.scripts.length, true)));
      old.append(sm, list);
    }
    bot("こんにちは。Instagram AI です。", "!何を作りたいですか？", "~下からタップして選んでください。書いて送ることもできます。", old);
    choices([entryCard("script"), entryCard("video"),
      g && t && g.enabled ? pill({ label: "前回と同じ型でつくる", sub: `${g.label} / ${t.label}`, soft: true, wide: true, onTap: () => { me("前回と同じ型でつくる"); startScript(true); } }) : null,
    ], "grid");
    ask("start", "例: リールの台本をつくりたい");
    lockInput(false);
  }

  function startVideo() {
    if (st.state && STATE[st.state].closed) return showState(st.state);
    if (!window.VIDEO.canEdit) {
      const box = document.createElement("div"); box.className = "pconly";
      box.appendChild(art(".ill.pc"));
      const p = document.createElement("p"); p.className = "pconly-t"; p.textContent = "動画編集はパソコンから使えます";
      const n = document.createElement("p"); n.className = "vnote"; n.textContent = "パソコンで同じページを開いてください。台本づくりは、このままスマホで使えます。";
      const c = document.createElement("button"); c.type = "button"; c.className = "cp full"; c.textContent = "このページのURLをコピー";
      c.addEventListener("click", () => copy(location.href, c));
      box.append(p, n, c);
      bot("ごめんなさい、スマホとタブレットでは動画編集を使えません。", box);
      choices([{ label: "台本をつくる", onTap: () => { me("台本をつくる"); startScript(); } }]);
      ask("start", "例: 台本をつくりたい");
      return;
    }
    bot("動画編集をひらきます。字幕にする文を入れて、動画を選んでください。", "~台本を先につくった場合は、台本の下の「この台本で動画をつくる」から始めると字幕が自動で入ります。");
    window.VIDEO.open("");
  }

  // 2. 台本: ジャンル → 型 → (話し方) → テーマ → 届けたい相手 → 経験(任意) → 本数 → 作成
  function startScript(same) {
    if (st.remaining.scripts <= 0 || st.state) return showState(st.state || "limit_scripts");
    if (same) {
      const pr = loadPrefs(), g = pr.genre && genreOf(pr.genre);
      if (g && g.enabled && g.types.includes(pr.type)) {
        setGenre(g.id); st.type = pr.type;
        if (g.positions && g.positions.some((p) => p.id === pr.position)) st.position = pr.position;
        return askTheme();
      }
    }
    askGenre();
  }
  function setGenre(id) {
    const g = genreOf(id);
    st.genre = id;
    if (!g.types.includes(st.type)) st.type = null;
    st.position = g.positions && g.positions.length ? (g.positions.some((p) => p.id === st.position) ? st.position : g.positions[0].id) : null;
  }
  function askGenre() {
    bot("!どのジャンルで発信していますか？");
    choices(st.catalog.genres.filter((g) => g.enabled).map((g) => ({ label: g.label, onTap: () => { me(g.label); setGenre(g.id); askType(); } })));
    ask("genre", "例: 美容、子育て、パン屋 など");
  }
  function pickType(id) {
    const t = typeOf(id);
    me(t.label); st.type = id;
    if (t.batch_only && st.count === 1) st.count = st.remaining.scripts >= 3 ? 3 : 1;
    const g = genreOf(st.genre);
    if (g.positions && g.positions.length) askPos(); else askTheme();
  }
  function typeChoices(all) {
    const g = genreOf(st.genre);
    const showAll = all || g.types.length <= TYPES_SHOWN + 1;
    const ids = showAll ? g.types : g.types.slice(0, TYPES_SHOWN);
    const items = [];
    ids.forEach((id, i) => {
      const t = typeOf(id);
      const needBatch = t.batch_only && st.remaining.scripts < 3;
      if (i === 1 && ids[0] === "omakase") items.push(rule("よく使う型"));
      if (i === TYPES_SHOWN) items.push(rule("ほかの型"));
      const b = chip(t.label, t.desc + (needBatch ? "(のこり3本以上で使えます)" : ""), needBatch, () => pickType(id), thumb(t.label));
      if (id === "omakase") b.classList.add("wide");
      if (i >= TYPES_SHOWN) b.classList.add("row", "wide");
      items.push(b);
    });
    if (!showAll) {
      const more = document.createElement("button"); more.type = "button"; more.className = "more-types";
      more.textContent = `ほかの型も見る(あと${g.types.length - TYPES_SHOWN}種類)`;
      more.addEventListener("click", () => { if (st.busy) return; typeChoices(true); const c = log.querySelectorAll(".qr .chip")[TYPES_SHOWN]; if (c) c.focus({ preventScroll: true }); });
      items.push(more);
    }
    choices(items, "grid");
  }
  function askType(quiet) {
    const g = genreOf(st.genre);
    bot(quiet ? null : `${g.label}ですね。`, "!台本の型を選んでください。", "~迷ったら「おまかせ」で、いろいろな型をまとめてつくれます。");
    typeChoices(false);
    ask("type", "例: トーク型");
  }
  function askPos() {
    const g = genreOf(st.genre);
    bot("!話し方はどちらにしますか？");
    choices(g.positions.map((p) => ({ label: p.label, onTap: () => { me(p.label); st.position = p.id; askTheme(); } })));
    ask("pos", "例: 教える先生型");
  }
  const example = (ph) => String(ph || "").replace(/^例:\s*/, "");
  function askTheme() {
    const g = genreOf(st.genre), ex = example(g.placeholders && g.placeholders.theme);
    bot("!何について発信しますか？", "テーマや商品を、下の欄に書いて送ってください。");
    choices([
      st.hint ? { label: st.hint, soft: true, onTap: () => setTheme(st.hint) } : null,
      st.theme && st.theme !== st.hint ? { label: `前と同じ: ${st.theme}`, soft: true, onTap: () => setTheme(st.theme) } : null,
      ex ? { label: `例: ${ex}`, sub: "この例で試す", onTap: () => setTheme(ex) } : null,
    ]);
    ask("theme", g.placeholders ? g.placeholders.theme : "例: インスタ初心者向けの投稿づくり講座", true);
  }
  function setTheme(t) { st.theme = clip(t.trim(), 60); st.hint = ""; me(st.theme); savePrefs(); askTarget(); }
  function askTarget() {
    const g = genreOf(st.genre), ex = example(g.placeholders && g.placeholders.target);
    bot("!誰に届けたいですか？", "届けたい相手を書いて送ってください。");
    choices([
      st.target ? { label: `前と同じ: ${st.target}`, soft: true, onTap: () => setTarget(st.target) } : null,
      ex ? { label: `例: ${ex}`, sub: "この例で試す", onTap: () => setTarget(ex) } : null,
    ]);
    ask("target", g.placeholders ? g.placeholders.target : "例: 毎日投稿してるのに伸びない30代の会社員", true);
  }
  function setTarget(t) { st.target = clip(t.trim(), 80); me(st.target); savePrefs(); askExtra(); }
  function askExtra() {
    bot("!あなたの経験や実績があれば教えてください。", "~本当のことだけ書いてください。なくても大丈夫です。");
    choices([{ label: "なしで進む", onTap: () => { me("なしで進む"); st.extra = ""; askCount(); } }]);
    ask("extra", "例: 子育てしながら在宅で1年、毎日発信を続けています", true);
  }
  function askCount() {
    if (st.count > st.remaining.scripts) st.count = [5, 3, 1].find((n) => n <= st.remaining.scripts) || 1;
    const batchOnly = typeOf(st.type).batch_only;
    bot("!何本つくりますか？", `~のこり${st.remaining.scripts}本です。`);
    choices(st.catalog.counts.map((o) => {
      const dis = o.n > st.remaining.scripts || (batchOnly && o.n === 1);
      return { label: o.label, disabled: dis, onTap: () => { me(o.label); st.count = o.n; savePrefs(); generate(); } };
    }));
    ask("count", "例: 3");
  }

  // 下の入力欄から送った文を、今の質問の答えとして受け取る
  const norm = (s) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  function matchGenre(t) {
    const x = norm(t);
    // 「AI副業」を「AI」より先に見る
    const gs = st.catalog.genres.filter((g) => g.enabled).sort((a, b) => b.label.length - a.label.length);
    return gs.find((g) => g.id !== "other" && (x.includes(norm(g.label)) || norm(g.label).split(/[・系]/).filter(Boolean).some((w) => w.length > 1 && x.includes(w))));
  }
  function matchType(t) {
    const g = genreOf(st.genre), x = norm(t).replace(/型$/, "");
    if (!x) return null;
    const ok = g.types.map(typeOf).filter((ty) => !(ty.batch_only && st.remaining.scripts < 3));
    return ok.find((ty) => norm(ty.label).replace(/型$/, "") === x) || ok.find((ty) => norm(ty.label).includes(x));
  }
  const ON_TEXT = {
    start(t) {
      me(t);
      if (/動画|編集|字幕|カット/.test(t) && !/台本/.test(t)) return startVideo();
      bot("台本づくりですね。");
      startScript();
    },
    genre(t) {
      me(t);
      const g = matchGenre(t);
      if (g) { setGenre(g.id); return askType(); }
      // 当てはまらないときは「その他」で進め、書いた言葉はテーマの候補に回す
      const other = st.catalog.genres.find((x) => x.id === "other" && x.enabled);
      if (!other) { bot("下のジャンルから選んでください。"); return askGenre(); }
      st.hint = clip(t.trim(), 60);
      bot(`「${st.hint}」は「${other.label}」のジャンルで進めますね。`);
      setGenre(other.id); askType(true);
    },
    type(t) {
      const ty = matchType(t);
      if (ty) return pickType(ty.id);
      me(t);
      bot("その型は見つかりませんでした。下から選んでください。", "~迷ったら「おまかせ」か「トーク型」がおすすめです。");
      typeChoices(false);
    },
    pos(t) {
      const g = genreOf(st.genre), x = norm(t);
      const p = g.positions.find((p) => x.includes(norm(p.label).replace(/型$/, ""))) || (/先生|教え/.test(t) ? g.positions.find((p) => p.id === "authority") : /仲間|等身大/.test(t) ? g.positions.find((p) => p.id === "peer") : null);
      if (p) { me(p.label); st.position = p.id; return askTheme(); }
      me(t); bot("下の2つから選んでください。"); askPos();
    },
    theme(t) { setTheme(t); },
    target(t) { setTarget(t); },
    extra(t) { st.extra = clip(t.trim(), 300); me(st.extra); askCount(); },
    count(t) {
      const n = parseInt(t.normalize("NFKC").replace(/[^0-9]/g, ""), 10);
      const ok = st.catalog.counts.find((o) => o.n === n && o.n <= st.remaining.scripts && !(typeOf(st.type).batch_only && o.n === 1));
      if (ok) { me(t); st.count = ok.n; savePrefs(); return generate(); }
      me(t); bot("下の本数から選んでください。"); askCount();
    },
    // できあがった後: 書いた文を次のテーマにして、同じ型でもう1本
    done(t) {
      if (st.remaining.scripts <= 0 || st.state) { me(t); return showState(st.state || "limit_scripts"); }
      setTheme(t);
    },
    limit(t) { me(t); showState(st.state || "limit_scripts"); },
  };
  function send() {
    const t = $("say").value.trim();
    if (!t || st.busy || $("say").disabled) return;
    $("say").value = ""; growSay(); syncSend();
    (ON_TEXT[st.step] || ON_TEXT.start)(t);
  }

  // ---- できあがり ----
  function scriptCard(s, i, n, fold) {
    const x = copyCard(s, i, n);
    if (fold) { x.pre.classList.add("fold"); const more = document.createElement("button"); more.type = "button"; more.className = "link unfold"; more.textContent = "全文を見る"; more.addEventListener("click", () => { x.pre.classList.remove("fold"); more.remove(); }); x.pre.after(more); }
    x.copyBtn.addEventListener("click", () => copy(s.body, x.copyBtn));
    if (window.VIDEO.canEdit) {
      const b3 = document.createElement("button"); b3.type = "button"; b3.className = "link vmake"; b3.textContent = "この台本で動画をつくる";
      b3.addEventListener("click", () => { if (st.state && STATE[st.state].closed) return; window.VIDEO.open(s.body); });
      x.card.append(b3);
    }
    return x.card;
  }
  function showResults(list) {
    const wrap = document.createElement("div");
    list.forEach((s, i) => wrap.appendChild(scriptCard(s, i, list.length, i > 0)));
    const parts = [`できあがりました。${list.length}本です。`, "~コピーして、撮影メモに貼ってください。", wrap];
    if (list.length > 1) {
      const all = document.createElement("button"); all.type = "button"; all.className = "cp full"; all.textContent = `${list.length}本まとめてコピー`;
      all.addEventListener("click", () => copy(list.map((s) => s.body).join("\n\n\n"), all));
      parts.push(all);
    }
    if (!window.VIDEO.canEdit) parts.push("~動画編集はパソコンから使えます。台本はそのままコピーして使えます。");
    bot(...parts);
    if (st.remaining.scripts <= 0) return showState("limit_scripts");
    afterChoices();
  }
  function afterChoices() {
    choices([
      { label: `テーマを変えてもう1本`, sub: `のこり${st.remaining.scripts}本`, onTap: () => { me("テーマを変えてもう1本"); askTheme(); } },
      { label: "ジャンル・型を選び直す", soft: true, onTap: () => { me("ジャンル・型を選び直す"); askGenre(); } },
      { label: "動画を編集する", soft: true, onTap: () => { me("動画を編集したい"); startVideo(); } },
    ]);
    ask("done", "次のテーマを書いて送る");
  }

  // 上限・受付停止・期限切れ: チャットの発言で知らせ、台本づくりの入力を止める(できた台本のコピーは残す)
  // keep: 最初の質問の選択肢(台本作成・動画編集)は残す(開いたとき・「はじめから」のとき)
  function showState(code, reason, keep) {
    const key = code === "closed" ? (STATE[reason] ? reason : "ended") : code;
    const s = STATE[key]; if (!s) return;
    st.state = key;
    if (s.closed) window.VIDEO.close();
    const parts = ["!" + s.t(), typeof s.m === "function" ? s.m() : s.m];
    if (DEMO && key === "limit_scripts") {
      const r = document.createElement("button"); r.type = "button"; r.className = "cp full"; r.textContent = "デモをはじめからやり直す";
      r.addEventListener("click", () => { window.DEMO.reset(); try { localStorage.removeItem(SAVED); } catch {} location.reload(); });
      parts.push(r);
    }
    bot(...parts);
    const canVideo = s.video && window.VIDEO.canEdit && st.remaining.videos > 0;
    if (!keep) choices([canVideo ? { label: "動画を編集する", onTap: () => { me("動画を編集したい"); startVideo(); } } : null]);
    st.step = "limit";
    lockInput(true, s.closed ? s.t() : "台本づくりはここまでです");
  }

  const PHASES = ["台本を書いています…", "見直しています…", "仕上げています…"];
  const TIMEOUT_MS = (n) => 150000 + (n - 1) * 15000; // 1本150秒、本数が多いほど少し延ばす
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, "");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // 送る → 応答(JSON)。通信が切れたら同じ request_id で1回だけ送り直す(できていれば同じ台本が返り、回数は二重に減らない)
  async function postGenerate(body, signal) {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(API + "/api/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
        const j = await r.json().catch(() => null);
        return j || { ok: false, code: "server" };
      } catch (e) {
        if (signal.aborted) return { ok: false, code: "slow" };
        if (i >= 1) return { ok: false, code: "net" };
        await wait(2000);
      }
    }
  }
  async function generate() {
    if (st.busy) return;
    st.busy = true; lockInput(true, "1本30秒〜1分ほど。画面はこのままでお待ちください"); $("restart").disabled = true;
    const dots = document.createElement("span"); dots.className = "typing"; dots.setAttribute("aria-hidden", "true"); dots.innerHTML = "<i></i><i></i><i></i>";
    const b = bot(PHASES[0], dots), ph = b.querySelector("p");
    let p = 0;
    const timer = setInterval(() => { p = Math.min(p + 1, 2); ph.textContent = PHASES[p]; }, 15000);
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), TIMEOUT_MS(st.count));
    let next = null;
    try {
      const inputs = { theme: st.theme, target: st.target, extra: st.extra };
      const key = JSON.stringify([st.genre, st.type, st.position, st.count, inputs]);
      // 前回が通信断・時間切れで、同じ内容をもういちど押したときは同じ request_id で取り直す
      if (!st.pending || st.pending.key !== key) st.pending = { key, id: rid() };
      const body = { t: token, request_id: st.pending.id, genre: st.genre, type: st.type, position: st.position, count: st.count, inputs };
      if (st.sitekey && window.turnstile) body.turnstile = await turnstileToken();
      const j = DEMO ? await window.DEMO.generate(body) : await postGenerate(body, ac.signal);
      if (j.ok) {
        st.pending = null;
        const at = new Date().toISOString();
        const list = j.scripts.map((s) => ({ ...s, at, batch: at }));
        st.scripts = mergeScripts(list, st.scripts);
        st.remaining = j.remaining;
        savePrefs(); saveScripts();
        next = () => showResults(list);
      } else if (j.code === "closed") { st.pending = null; next = () => showState("closed", j.reason); }
      else if (j.code === "bad_input") {
        st.pending = null;
        next = () => { bot("入力を確かめてください。"); if (j.field === "target") askTarget(); else askTheme(); };
      } else {
        if (j.remaining) st.remaining = j.remaining;
        if (["limit_scripts", "budget_total", "budget_daily"].includes(j.code)) { st.pending = null; next = () => showState(j.code); }
        else { if (!["net", "slow", "busy"].includes(j.code)) st.pending = null; next = () => retry(MSG[j.code] || MSG.gen_failed); }
      }
    } catch { next = () => retry(MSG.net); }
    finally {
      clearTimeout(to); clearInterval(timer);
      b.closest(".msg").remove();
      st.busy = false; $("restart").disabled = false; lockInput(false); renderRemain();
      if (next) next();
    }
  }
  function retry(text) {
    bot(text);
    choices([{ label: "もういちど作る", onTap: () => { me("もういちど作る"); generate(); } }, { label: "テーマを変える", soft: true, onTap: () => { me("テーマを変える"); askTheme(); } }]);
    st.step = "done";
  }

  function turnstileToken() {
    return new Promise((res) => {
      const d = document.createElement("div"); document.body.appendChild(d);
      window.turnstile.render(d, { sitekey: st.sitekey, callback: (t) => { d.remove(); res(t); } });
    });
  }

  // 「はじめから」: 会話だけを消して最初の質問に戻る(作った台本と回数はそのまま)
  function restart() {
    if (st.busy) return;
    window.VIDEO.close();
    log.innerHTML = ""; st.hint = "";
    welcome();
    if (st.state) showState(st.state, null, true);
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  async function init() {
    if (!token && !DEMO) return showClosed("ended");
    let j;
    if (DEMO) j = await window.DEMO.session();
    else {
      // 通信の失敗・サーバの不調は「終了」と出さない(サーバが closed を返したときだけ終了の画面)
      try {
        const r = await fetch(API + "/api/session?t=" + encodeURIComponent(token), { cache: "no-store" });
        j = await r.json().catch(() => null);
      } catch { j = null; }
      if (!j) return showOffline();
    }
    if (!j.ok) return j.code === "closed" ? showClosed(j.reason) : showOffline();
    st.catalog = j.catalog; st.remaining = j.remaining; st.sitekey = j.turnstile_sitekey || null;
    st.limitTotal = j.script_limit || 0;
    if (j.expires_at) { const u = untilText(j.expires_at); $("until").textContent = u; $("until").hidden = !u; }
    if (st.sitekey) { const s = document.createElement("script"); s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js"; s.async = true; document.head.appendChild(s); }
    const pr = loadPrefs();
    if ([1, 3, 5].includes(pr.count) && pr.count <= st.remaining.scripts) st.count = pr.count;
    st.theme = pr.theme || ""; st.target = pr.target || "";
    // Instagram・LINE などのアプリ内ブラウザは保存データがアプリごとに別になるため、Safari/Chrome で開くよう案内する
    if (/Instagram|FBAN|FBAV|FB_IAB|\bLine\/|TikTok|musical_ly|BytedanceWebview|KAKAOTALK/.test(navigator.userAgent)) $("inApp").hidden = false;
    if (DEMO) $("demoTag").hidden = false;
    $("app").hidden = false;
    // 動画の書き出し回数: デモは端末内(localStorage)、本番はサーバの動画枠で数える(書き出せたときだけ1回)
    window.VIDEO.init({
      remaining: () => st.remaining.videos || 0,
      consume: async () => {
        const j = DEMO ? await window.DEMO.video()
          : await fetch(API + "/api/video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: token }) }).then((r) => r.json()).catch(() => null);
        if (!j) return { ok: false, code: "net" };
        if (j.remaining) st.remaining = j.remaining;
        if (!j.ok && j.code === "closed") showState("closed", j.reason);
        return j;
      },
      // 字幕補助(字幕の文と動画の長さだけを送る)。使えないとき・失敗したときは null(画面は端末の区切りで続ける)
      captions: async (text, duration) => {
        if (DEMO) return null;
        const j = await fetch(API + "/api/captions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: token, text, duration }) }).then((r) => r.json()).catch(() => null);
        if (j && j.remaining) st.remaining = j.remaining;
        if (j && !j.ok && j.code === "closed") showState("closed", j.reason);
        return j && j.ok ? j : null;
      },
      // 動画編集を開いている間はチャットを隠す。閉じたらチャットの最後に戻る
      onToggle: (open) => { $("app").classList.toggle("vopen", open); if (!open) scrollEnd(); },
    });
    // 台本の控え(サーバ+この端末)を戻す
    st.scripts = mergeScripts(Array.isArray(j.scripts) ? j.scripts.map((s) => ({ ...s, batch: s.at })) : [], loadSaved());
    saveScripts();
    renderRemain();
    welcome();
    if (st.remaining.scripts <= 0) showState("limit_scripts", null, true);

    const say = $("say");
    say.addEventListener("input", () => { growSay(); syncSend(); });
    // Enter で送る(Shift+Enter と変換中は改行・確定)。スマホは送るボタンで送る
    say.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && hasHover()) { e.preventDefault(); send(); } });
    $("composer").addEventListener("submit", (e) => { e.preventDefault(); send(); });
    $("restart").addEventListener("click", restart);
    $("inAppCopy").addEventListener("click", () => copy(location.href, $("inAppCopy")));
  }
  $("reopen").addEventListener("click", () => location.reload());
  init();
})();
