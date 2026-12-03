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
  const st = { allTypes: false, catalog: null, remaining: { scripts: 0, videos: 0 }, genre: null, type: null, position: null, count: 1, busy: false, editing: false, scripts: [], sitekey: null, state: null, pending: null, videoOpen: false };

  const MSG = {
    busy: "いま作っています。終わるまでお待ちください。",
    gen_failed: "うまく作れませんでした。回数は減っていません。もう一度おしてください。",
    bad_turnstile: "もう一度おしてください。",
    net: "通信がうまくいきませんでした。電波のよい所でもう一度おしてください。作り終わっていれば、同じ台本を受け取れます(回数は二重に減りません)。",
    server: "いま混み合っています。回数は減っていません。少し待ってから、もう一度おしてください。",
    slow: "時間がかかっているため、待つのをやめました。もう一度おすと、作り終わっていれば同じ台本を受け取れます(回数は二重に減りません)。",
  };

  // 上限・受付停止・期限切れの見出しと本文(状態ごとに分ける)。closed=入力も動画編集も止める
  const STATE = {
    limit_scripts: { t: () => (st.limitTotal ? `台本は${st.limitTotal}本ぜんぶ作りました` : "台本はぜんぶ作りました"), m: "作った台本は下に残っています。", limited: true, video: true },
    budget_daily: { t: () => "今日の受付はここまでです", m: () => `明日また使えます。のこり${st.remaining.scripts}本はそのまま残ります。`, limited: false, video: true },
    budget_total: { t: () => "受付を終了しました", m: "作った台本は下に残っています。", limited: true, video: false, closed: true },
    expired: { t: () => "このリンクは終了しました", m: "期限を過ぎました。作った台本は下に残っています。", limited: true, video: false, closed: true },
    killed: { t: () => "受付を終了しました", m: "作った台本は下に残っています。", limited: true, video: false, closed: true },
    ended: { t: () => "このリンクは終了しました", m: "作った台本は下に残っています。", limited: true, video: false, closed: true },
  };
  // 開いた時点で閉じていたとき(入力画面は出さない)
  const CLOSED = {
    expired: ["このリンクは終了しました", "期限を過ぎました。ご参加ありがとうございました。"],
    killed: ["受付を終了しました", "ご参加ありがとうございました。"],
    ended: ["このリンクは終了しました", "ご参加ありがとうございました。"],
  };
  const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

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
    showClosed("ended", "うまく開けませんでした", "通信の調子がよくないようです。少し待ってから、もう一度お試しください。", true);
  }

  // 上限・受付停止・期限切れ: 画面は閉じず、入力と生成ボタンだけ止める(できた台本・コピー・書き出した動画は残す)
  function showState(code, reason) {
    const key = code === "closed" ? (STATE[reason] ? reason : "ended") : code;
    const s = STATE[key]; if (!s) return;
    st.state = key;
    $("limitTitle").textContent = s.t();
    $("limitMsg").textContent = typeof s.m === "function" ? s.m() : s.m;
    $("limit").hidden = false;
    // 入力をやり直している途中でも、止めるときはできあがりの表示に戻す(コピーのボタンを出す)
    if (s.limited) { st.editing = false; $("app").classList.remove("editing"); }
    $("app").classList.toggle("limited", s.limited);
    $("app").classList.toggle("closedNow", !!s.closed);
    $("limitVideo").hidden = !(s.video && window.VIDEO.canEdit && st.remaining.videos > 0);
    if (s.closed) window.VIDEO.close();
    renderResults(false);
    $("limit").scrollIntoView({ behavior: smooth(), block: "start" });
  }
  function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } }
  function savePrefs() {
    try { localStorage.setItem(PREFS, JSON.stringify({ genre: st.genre, type: st.type, position: st.position, count: st.count, theme: $("theme").value, target: $("target").value })); } catch {}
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

  function chip(label, sub, checked, disabled, tag, onTap, icon) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "chip"; b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(!!checked));
    if (disabled) b.setAttribute("aria-disabled", "true");
    b.innerHTML = "";
    if (icon) { b.classList.add("ty"); b.appendChild(icon); }
    const s = document.createElement("span"); s.className = "nm"; b.appendChild(s);
    // 型名は語の切れ目でだけ折り返す(「画面操作 / アフレコ型」)
    if (icon) label.replace(BREAK, "|").replace(/([×・])/g, "$1|").split("|").forEach((w, i) => { if (i) s.appendChild(document.createElement("wbr")); s.append(w); });
    else s.textContent = label;
    if (sub) { const m = document.createElement("small"); m.textContent = sub; b.appendChild(m); }
    if (tag) { const t = document.createElement("span"); t.className = "tag"; t.textContent = tag; b.appendChild(t); }
    b.addEventListener("click", () => { if (!disabled && !st.busy) onTap(); });
    return b;
  }
  function segBtn(label, checked, disabled, onTap) {
    const b = document.createElement("button");
    b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(!!checked));
    const m = label.match(/^(.+?)(\(.+\))$/); // 「1週間分(3本)」→ 2行(かっこ側を小さく)
    if (m) { b.append(m[1]); const sm = document.createElement("small"); sm.textContent = m[2]; b.appendChild(sm); } else b.textContent = label;
    if (disabled) b.setAttribute("aria-disabled", "true");
    b.addEventListener("click", () => { if (!disabled && !st.busy) onTap(); });
    return b;
  }

  // 期限の日付(サーバが返した日時を日本時間で表示するだけ。閉じるかどうかはサーバの応答で決める)
  function untilText(iso) {
    const d = new Date(iso); if (!isFinite(d)) return "";
    try { return new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric" }).format(d) + "まで"; } catch { return ""; }
  }

  function render() {
    const c = st.catalog;
    if (st.count > st.remaining.scripts) st.count = [5, 3, 1].find((n) => n <= st.remaining.scripts) || 1;
    const rb = document.createElement("b"); rb.textContent = st.remaining.scripts;
    $("remain").replaceChildren("のこり", rb, "本");
    $("badgeRemain").textContent = st.remaining.scripts;
    // ① ジャンル
    const gbox = $("genres"); gbox.innerHTML = "";
    c.genres.forEach((g) => gbox.appendChild(chip(g.label, null, st.genre === g.id, !g.enabled, g.badge, () => {
      if (st.genre !== g.id) st.allTypes = false;
      st.genre = g.id;
      const gg = genreOf(g.id);
      if (!gg.types.includes(st.type)) st.type = null;
      st.position = gg.positions && gg.positions.length ? (gg.positions.some((p) => p.id === st.position) ? st.position : gg.positions[0].id) : null;
      const first = !st.type; render(); savePrefs();
      if (first) reveal("s2");
    })));
    // ② 型(よく使う型は2列のカード、ほかの型は1列の低い行)
    const g = st.genre ? genreOf(st.genre) : null;
    const tbox = $("types"); tbox.innerHTML = "";
    $("typeHint").hidden = !!g;
    if (g) {
      const sel = g.types.indexOf(st.type);
      const showAll = st.allTypes || g.types.length <= TYPES_SHOWN + 1 || sel >= TYPES_SHOWN;
      const ids = showAll ? g.types : g.types.slice(0, TYPES_SHOWN);
      ids.forEach((id, i) => {
        const t = typeOf(id);
        const needBatch = t.batch_only && st.remaining.scripts < 3;
        if (i === 1 && ids[0] === "omakase") tbox.appendChild(rule("よく使う型"));
        if (i === TYPES_SHOWN) tbox.appendChild(rule("ほかの型"));
        const b = chip(t.label, t.desc + (needBatch ? "(のこり3本以上で使えます)" : ""), st.type === id, needBatch, null, () => {
          st.type = id;
          if (t.batch_only && st.count === 1) st.count = Math.min(3, st.remaining.scripts) >= 3 ? 3 : 1;
          render(); savePrefs();
          if (!$("theme").value.trim()) reveal(g.positions && g.positions.length ? "posWrap" : "s3");
        }, thumb(t.label));
        if (id === "omakase") b.classList.add("wide");
        if (i >= TYPES_SHOWN) b.classList.add("row");
        tbox.appendChild(b);
      });
    }
    const more = $("moreTypes");
    more.hidden = !g || st.allTypes || g.types.length <= TYPES_SHOWN + 1 || g.types.indexOf(st.type) >= TYPES_SHOWN;
    if (!more.hidden) more.textContent = `ほかの型も見る(あと${g.types.length - TYPES_SHOWN}種類)`;
    const pw = $("posWrap"), pbox = $("pos"); pbox.innerHTML = "";
    pw.hidden = !(g && g.positions && g.positions.length);
    if (!pw.hidden) g.positions.forEach((p) => pbox.appendChild(segBtn(p.label, st.position === p.id, false, () => { st.position = p.id; render(); savePrefs(); })));
    // 入力のプレースホルダー
    if (g && g.placeholders) { $("theme").placeholder = g.placeholders.theme; $("target").placeholder = g.placeholders.target; }
    else { $("theme").placeholder = "例: インスタ初心者向けの投稿づくり講座"; $("target").placeholder = "例: 毎日投稿してるのに伸びない30代の会社員"; }
    // 本数
    const cbox = $("counts"); cbox.innerHTML = "";
    const isBatchOnly = st.type && typeOf(st.type).batch_only;
    c.counts.forEach((o) => {
      const dis = o.n > st.remaining.scripts || (isBatchOnly && o.n === 1);
      cbox.appendChild(segBtn(o.label, st.count === o.n, dis, () => { st.count = o.n; render(); savePrefs(); }));
    });
    updateBar();
  }

  function need() {
    if (st.remaining.scripts <= 0) return "のこりの本数がありません";
    if (!st.genre) return "ジャンルを選んでください";
    if (!st.type) return "台本の型を選んでください";
    if (!$("theme").value.trim()) return "テーマを入力してください";
    if (!$("target").value.trim()) return "届けたい相手を入力してください";
    if (st.count > st.remaining.scripts) return "本数を減らしてください";
    return "";
  }
  const latest = () => st.scripts.filter((s) => s.batch === (st.scripts[0] && st.scripts[0].batch));
  // 固定バー: 未入力なら「次にすること」を白いボタンの文言に出し(押すとその手順へ)、そろったら黄の「台本を○本つくる」。
  // 動画編集を開いている間は「字幕入りで書き出す」に差し替える
  function updateBar() {
    const done = st.scripts.length > 0 && !st.editing;
    const video = st.videoOpen;
    $("go").hidden = done || video; $("copyAll").hidden = !done || video; $("again").hidden = !done || video;
    $("barExport").hidden = !video;
    const n1 = latest().length;
    $("copyAll").textContent = n1 > 1 ? "全部コピー" : "コピー";
    $("again").textContent = st.remaining.scripts > 0 ? "テーマを変えて作る" : "入力を見る";
    if (st.busy) return;
    const n = done ? "" : need();
    $("need").textContent = n;
    $("go").disabled = false;
    $("go").classList.toggle("ready", !n);
    $("go").textContent = n || `台本を${st.count}本つくる(のこり${st.remaining.scripts}→${st.remaining.scripts - st.count}本)`;
  }
  // 足りない手順へ寄せる(入力欄ならフォーカス)
  function toMissing() {
    const id = !st.genre ? "s1" : !st.type ? "s2" : !$("theme").value.trim() ? "theme" : !$("target").value.trim() ? "target" : "s3";
    const e = $(id);
    if (e.tagName === "INPUT") { e.focus({ preventScroll: true }); e.scrollIntoView({ behavior: smooth(), block: "center" }); }
    else e.scrollIntoView({ behavior: smooth(), block: "start" });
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
  // 選んだ次の手順を画面に入れる(すでに見えていれば動かさない)
  function reveal(id) {
    const e = $(id); if (!e || e.hidden) return;
    const r = e.getBoundingClientRect(), barTop = $("bar").getBoundingClientRect().top;
    if (r.top >= 0 && r.top < barTop - 160) return;
    e.scrollIntoView({ behavior: smooth(), block: "start" });
  }
  function notice(t) { const m = $("msg"); m.textContent = t || ""; m.hidden = !t; if (t) m.scrollIntoView({ behavior: smooth(), block: "center" }); }

  // 選んだ内容のまとめ(できあがり後は手順1〜3をこの1枚に畳む)
  function renderSummary() {
    const g = st.genre && genreOf(st.genre), t = st.type && typeOf(st.type);
    const p = g && g.positions && g.positions.find((x) => x.id === st.position);
    $("sumA").textContent = [g && g.label, t && t.label, p && p.label].filter(Boolean).join(" / ");
    $("sumB").textContent = `${$("theme").value.trim()} → ${$("target").value.trim()}`;
  }
  // コピーしたあとの次の一手(2つだけ)
  function nextSteps(card, body) {
    let box = card.querySelector(".next");
    if (box) { box.hidden = false; return; }
    box = document.createElement("div"); box.className = "next";
    if (st.remaining.scripts > 0 && !$("app").classList.contains("limited")) {
      const a = document.createElement("button"); a.type = "button"; a.className = "cp"; a.textContent = `テーマを変えてもう1本(のこり${st.remaining.scripts}本)`;
      a.addEventListener("click", startAgain); box.appendChild(a);
    }
    if (window.VIDEO.canEdit && !$("app").classList.contains("closedNow")) {
      const b = document.createElement("button"); b.type = "button"; b.className = "cp"; b.textContent = "動画に字幕を入れる";
      b.addEventListener("click", () => window.VIDEO.open(body)); box.appendChild(b);
    }
    if (box.children.length) card.appendChild(box);
  }
  function scriptCard(s, i, n, fold) {
    const x = copyCard(s, i, n);
    if (fold) { x.pre.classList.add("fold"); const more = document.createElement("button"); more.type = "button"; more.className = "link unfold"; more.textContent = "全文を見る"; more.addEventListener("click", () => { x.pre.classList.remove("fold"); more.remove(); }); x.pre.after(more); }
    x.copyBtn.addEventListener("click", () => { copy(s.body, x.copyBtn); nextSteps(x.card, s.body); });
    if (window.VIDEO.canEdit && !$("app").classList.contains("closedNow")) {
      const b3 = document.createElement("button"); b3.type = "button"; b3.className = "link vmake"; b3.textContent = "この台本で動画をつくる"; b3.addEventListener("click", () => window.VIDEO.open(s.body));
      x.card.append(b3);
    }
    return x.card;
  }
  // できあがり: 最新の分は開いて出し(3本・5本の2本目以降は先頭3行で畳む)、前に作った分は下に畳んで残す
  function renderResults(scroll) {
    const box = $("cards"); box.innerHTML = "";
    const now = latest(), old = st.scripts.slice(now.length);
    now.forEach((s, i) => box.appendChild(scriptCard(s, i, now.length, i > 0)));
    const ob = $("older"); ob.innerHTML = ""; ob.hidden = !old.length;
    if (old.length) {
      const d = document.createElement("details"); d.className = "older";
      const sm = document.createElement("summary"); sm.textContent = `前に作った台本(${old.length}本)`;
      const list = document.createElement("div"); list.className = "older-cards";
      old.forEach((s, i) => list.appendChild(scriptCard(s, i, old.length, true)));
      d.append(sm, list); ob.appendChild(d);
    }
    const has = st.scripts.length > 0;
    // 動画編集はパソコンだけ。スマホ・タブレットは案内を出す
    $("pcOnly").hidden = !has || window.VIDEO.canEdit || $("app").classList.contains("closedNow");
    $("results").hidden = !has; $("resN").textContent = now.length;
    $("app").classList.toggle("done", has && !st.editing);
    $("summary").hidden = !has || st.editing;
    if (has) renderSummary();
    updateBar();
    if (has && scroll) window.scrollTo({ top: 0, behavior: "auto" });
  }

  const WAIT = "1本30秒〜1分ほど。画面はこのままでお待ちください";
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
    if (st.busy || need()) return;
    ["eTheme", "eTarget"].forEach((i) => ($(i).hidden = true));
    notice("");
    st.busy = true; $("progress").hidden = false; $("go").disabled = true; $("go").classList.remove("ready");
    let p = 0; $("go").textContent = PHASES[0];
    $("need").textContent = WAIT; $("need").classList.remove("sr"); // 待ち時間の案内は見える形で出す
    const timer = setInterval(() => { p = Math.min(p + 1, 2); $("go").textContent = PHASES[p]; }, 15000);
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), TIMEOUT_MS(st.count));
    try {
      const inputs = { theme: $("theme").value, target: $("target").value, extra: $("extra").value };
      const key = JSON.stringify([st.genre, st.type, st.position, st.count, inputs]);
      // 前回が通信断・時間切れで、同じ内容をもう一度おしたときは同じ request_id で取り直す
      if (!st.pending || st.pending.key !== key) st.pending = { key, id: rid() };
      const body = { t: token, request_id: st.pending.id, genre: st.genre, type: st.type, position: st.position, count: st.count, inputs };
      if (st.sitekey && window.turnstile) body.turnstile = await turnstileToken();
      const j = DEMO ? await window.DEMO.generate(body) : await postGenerate(body, ac.signal);
      if (j.ok) {
        st.pending = null;
        const at = new Date().toISOString();
        st.scripts = mergeScripts(j.scripts.map((s) => ({ ...s, at, batch: at })), st.scripts);
        st.remaining = j.remaining; st.editing = false; $("app").classList.remove("editing");
        savePrefs(); saveScripts(); renderResults(true);
        if (st.remaining.scripts <= 0) showState("limit_scripts");
      } else if (j.code === "closed") { st.pending = null; showState("closed", j.reason); }
      else if (j.code === "bad_input") {
        st.pending = null;
        if (j.field === "theme") $("eTheme").hidden = false; else if (j.field === "target") $("eTarget").hidden = false;
        else notice("入力を確かめてください。");
      } else {
        if (j.remaining) st.remaining = j.remaining;
        if (["limit_scripts", "budget_total", "budget_daily"].includes(j.code)) { st.pending = null; showState(j.code); }
        else { if (!["net", "slow", "busy"].includes(j.code)) st.pending = null; notice(MSG[j.code] || MSG.gen_failed); }
      }
    } catch { notice(MSG.net); }
    finally { clearTimeout(to); clearInterval(timer); st.busy = false; $("progress").hidden = true; $("need").classList.add("sr"); render(); }
  }

  function turnstileToken() {
    return new Promise((res) => {
      const d = document.createElement("div"); document.body.appendChild(d);
      window.turnstile.render(d, { sitekey: st.sitekey, callback: (t) => { d.remove(); res(t); } });
    });
  }

  // 「テーマを変えて作る」: できた台本は消さずに残し、手順3のテーマ欄へ
  function startAgain() {
    if (st.remaining.scripts <= 0 || $("app").classList.contains("limited")) { $("limit").scrollIntoView({ behavior: smooth(), block: "start" }); return; }
    window.VIDEO.close();
    st.editing = true; $("app").classList.add("editing"); $("app").classList.remove("done"); $("summary").hidden = true;
    updateBar();
    const e = $("theme"); e.focus({ preventScroll: true }); e.select();
    $("s3").scrollIntoView({ behavior: "auto", block: "start" });
  }

  // ヒーローの2つの入口。台本作成は手順1へ、動画編集はパソコンなら編集画面を開く(台本なしで字幕を手入力)。
  // スマホ・タブレットは同じ位置・同じ大きさのカードに「パソコンからご利用ください」を出す
  function entries() {
    $("entryScript").addEventListener("click", () => $("s1").scrollIntoView({ behavior: smooth(), block: "start" }));
    const ev = $("entryVideo");
    if (window.VIDEO.canEdit) { ev.addEventListener("click", () => window.VIDEO.open("")); return; }
    const d = document.createElement("div"); d.id = "entryVideo"; d.className = "entry-card off";
    const art = document.createElement("span"); art.className = "en-art"; art.appendChild(document.querySelector("#pcOnly .ill").cloneNode(true));
    const t = document.createElement("span"); t.className = "en-t"; t.textContent = "動画編集";
    const n = document.createElement("span"); n.className = "en-s"; n.append("パソコンから", document.createElement("wbr"), "ご利用ください");
    d.append(art, t, n); ev.replaceWith(d);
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
    const pr = loadPrefs(), g = pr.genre && genreOf(pr.genre);
    if (g && g.enabled) {
      st.genre = g.id;
      if (pr.type && g.types.includes(pr.type)) st.type = pr.type;
      st.position = g.positions && g.positions.length ? (g.positions.some((p) => p.id === pr.position) ? pr.position : g.positions[0].id) : null;
    }
    if ([1, 3, 5].includes(pr.count) && pr.count <= st.remaining.scripts) st.count = pr.count;
    else st.count = 1;
    $("theme").value = pr.theme || ""; $("target").value = pr.target || "";
    // 前に使った人は、ヒーローを小さくして手順から始める
    if (pr.theme) $("app").classList.add("returning");
    entries();
    // Instagram・LINE などのアプリ内ブラウザは保存データがアプリごとに別になるため、Safari/Chrome で開くよう案内する
    if (/Instagram|FBAN|FBAV|FB_IAB|\bLine\/|TikTok|musical_ly|BytedanceWebview|KAKAOTALK/.test(navigator.userAgent)) $("inApp").hidden = false;
    if (DEMO) {
      $("demoTag").hidden = false; $("demoReset").hidden = false;
      $("demoReset").addEventListener("click", () => { window.DEMO.reset(); try { localStorage.removeItem(SAVED); } catch {} location.reload(); });
    }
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
      onToggle: (open) => { st.videoOpen = open; updateBar(); },
    });
    // 台本の控え(サーバ+この端末)を戻す
    st.scripts = mergeScripts(Array.isArray(j.scripts) ? j.scripts.map((s) => ({ ...s, batch: s.at })) : [], loadSaved());
    saveScripts();
    render();
    if (st.scripts.length) renderResults(false);
    if (st.remaining.scripts <= 0) showState("limit_scripts");
    ["theme", "target"].forEach((i) => $(i).addEventListener("input", () => { updateBar(); savePrefs(); }));
    // キーボードの「次へ」で相手の欄へ、「完了」でキーボードを閉じる
    $("theme").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("target").focus(); } });
    $("target").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); $("target").blur(); } });
    $("go").addEventListener("click", () => { if (st.busy) return; if (need()) toMissing(); else generate(); });
    $("moreTypes").addEventListener("click", () => { st.allTypes = true; render(); const c = $("types").querySelectorAll(".chip")[TYPES_SHOWN]; if (c) c.focus({ preventScroll: true }); });
    $("edit").addEventListener("click", () => { st.editing = true; $("app").classList.add("editing"); $("app").classList.remove("done"); $("summary").hidden = true; updateBar(); $("s1").scrollIntoView({ behavior: "auto", block: "start" }); });
    $("copyAll").addEventListener("click", () => copy(latest().map((s) => s.body).join("\n\n\n"), $("copyAll")));
    $("copyUrl").addEventListener("click", () => copy(location.href, $("copyUrl")));
    $("inAppCopy").addEventListener("click", () => copy(location.href, $("inAppCopy")));
    $("again").addEventListener("click", startAgain);
    $("limitVideo").addEventListener("click", () => window.VIDEO.open(st.scripts[0] ? st.scripts[0].body : ""));
    $("barExport").addEventListener("click", () => $("vGo").click());
  }
  $("reopen").addEventListener("click", () => location.reload());
  init();
})();
