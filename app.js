(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const token = new URLSearchParams(location.search).get("t");
  const PREFS = "app:v1:prefs";
  const API = ((window.APP_CONFIG && window.APP_CONFIG.API_BASE) || "").replace(/\/+$/, "");
  // デモ版: サーバを呼ばず demo.js のモックで動く(トークン不要)
  const DEMO = !!(window.APP_CONFIG && window.APP_CONFIG.DEMO_MODE && window.DEMO);
  const TYPES_SHOWN = 7; // おまかせ + 6種(2列で端数を出さない)
  const st = { allTypes: false, catalog: null, remaining: { scripts: 0, videos: 0 }, genre: null, type: null, position: null, count: 1, busy: false, editing: false, scripts: [], sitekey: null };

  const MSG = {
    limit_scripts: "台本の上限に達しました。ご利用ありがとうございました。",
    limit_videos: "動画編集の上限に達しました。",
    budget_daily: "今日はたくさん使われたため、いったん受付を止めています。明日またお試しください。",
    budget_total: "受付を終了しました。ご利用ありがとうございました。",
    busy: "いま作っています。終わるまでお待ちください。",
    gen_failed: "うまく作れませんでした。回数は減っていません。もう一度おしてください。",
    bad_turnstile: "もう一度おしてください。",
    net: "通信がうまくいきませんでした。電波のよい所でもう一度おしてください。",
  };

  const CLOSED = {
    expired: ["このリンクの期限が切れました", "ご参加ありがとうございました。"],
    killed: ["受付を終了しました", "ご参加ありがとうございました。"],
  };
  function showClosed(reason) {
    const c = CLOSED[reason];
    if (c) { $("closedTitle").textContent = c[0]; $("closedMsg").textContent = c[1]; }
    $("app").hidden = true; $("closed").hidden = false; document.title = "終了しました";
  }
  // 上限到達: 入力部分と生成ボタンを隠し、平易なメッセージだけ出す(できた台本のコピーは残す)
  function showLimit(msg) {
    $("limitMsg").textContent = msg; $("limit").hidden = false; $("app").classList.add("limited");
    $("limit").scrollIntoView({ behavior: "smooth", block: "start" });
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
    "おまかせ(最適配分)": '<rect x="6" y="8" width="11" height="14" rx="2"/><rect class="p" x="19" y="8" width="11" height="14" rx="2"/><rect x="6" y="26" width="11" height="14" rx="2"/><rect x="19" y="26" width="11" height="14" rx="2"/>',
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
    // ② 型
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
  // 固定バー: 未入力なら「次にすること」を白いボタンの文言に出し(押すとその手順へ)、そろったら黄の「台本をつくる」
  function updateBar() {
    const done = st.scripts.length > 0 && !st.editing;
    $("go").hidden = done; $("copyAll").hidden = !done; $("again").hidden = !done;
    if (st.busy) { $("need").textContent = WAIT; return; }
    const n = done ? "" : need();
    $("need").textContent = n;
    $("go").disabled = false;
    $("go").classList.toggle("ready", !n);
    $("go").textContent = n || "台本をつくる";
  }
  // 足りない手順へ寄せる(入力欄ならフォーカス)
  function toMissing() {
    const id = !st.genre ? "s1" : !st.type ? "s2" : !$("theme").value.trim() ? "theme" : !$("target").value.trim() ? "target" : "s3";
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const e = $(id);
    if (e.tagName === "INPUT") { e.focus({ preventScroll: true }); e.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" }); }
    else e.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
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
    const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    e.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }
  function notice(t) { const m = $("msg"); m.textContent = t || ""; m.hidden = !t; if (t) m.scrollIntoView({ behavior: "smooth", block: "center" }); }

  // 選んだ内容のまとめ(できあがり後は手順1〜3をこの1枚に畳む)
  function renderSummary() {
    const g = st.genre && genreOf(st.genre), t = st.type && typeOf(st.type);
    const p = g && g.positions && g.positions.find((x) => x.id === st.position);
    $("sumA").textContent = [g && g.label, t && t.label, p && p.label].filter(Boolean).join(" / ");
    $("sumB").textContent = `${$("theme").value.trim()} → ${$("target").value.trim()}`;
  }
  function renderResults() {
    const box = $("cards"); box.innerHTML = "";
    st.scripts.forEach((s, i) => {
      const card = document.createElement("article"); card.className = "card";
      const head = document.createElement("div"); head.className = "card-head";
      const num = document.createElement("span"); num.className = "num"; num.textContent = i + 1;
      const lab = document.createElement("span"); lab.className = "card-tag"; lab.textContent = (s.label || "台本").replace(/^\d+本目\s*/, "") || "台本";
      head.append(num, lab);
      const pre = document.createElement("pre"); pre.textContent = s.body;
      const b2 = document.createElement("button"); b2.type = "button"; b2.className = "cp full"; b2.textContent = st.scripts.length > 1 ? `${i + 1}本目をコピー` : "コピー"; b2.addEventListener("click", () => copy(s.body, b2));
      card.append(head, pre, b2);
      // 動画編集はパソコンだけ。スマホ・タブレットは下の案内を出す
      if (window.VIDEO.canEdit) {
        const b3 = document.createElement("button"); b3.type = "button"; b3.className = "link vmake"; b3.textContent = "この台本で動画をつくる"; b3.addEventListener("click", () => window.VIDEO.open(s.body));
        card.append(b3);
      }
      box.appendChild(card);
    });
    const has = st.scripts.length > 0;
    $("pcOnly").hidden = !has || window.VIDEO.canEdit;
    st.editing = false;
    $("results").hidden = !has; $("resN").textContent = st.scripts.length;
    $("app").classList.toggle("done", has); $("app").classList.remove("editing");
    $("summary").hidden = !has;
    if (has) renderSummary();
    updateBar();
    if (has) window.scrollTo({ top: 0, behavior: "auto" });
  }

  const WAIT = "1本30秒〜1分ほど。このままお待ちください";
  const PHASES = ["内容を考えています…", "台本を書いています…", "仕上げています…"];
  async function generate() {
    if (st.busy || need()) return;
    ["eTheme", "eTarget"].forEach((i) => ($(i).hidden = true));
    notice("");
    st.busy = true; $("progress").hidden = false; $("go").disabled = true; $("go").classList.remove("ready");
    let p = 0; $("go").textContent = PHASES[0]; updateBarBusy();
    const timer = setInterval(() => { p = Math.min(p + 1, 2); $("go").textContent = PHASES[p]; }, 12000);
    try {
      const body = { t: token, genre: st.genre, type: st.type, position: st.position, count: st.count, inputs: { theme: $("theme").value, target: $("target").value, extra: $("extra").value } };
      if (st.sitekey && window.turnstile) body.turnstile = await turnstileToken();
      const j = DEMO ? await window.DEMO.generate(body)
        : await fetch(API + "/api/generate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => null);
      if (!j) throw new Error("net");
      if (j.ok) {
        st.scripts = j.scripts; st.remaining = j.remaining; savePrefs(); renderResults();
        if (st.remaining.scripts <= 0) showLimit(MSG.limit_scripts);
      } else if (j.code === "closed") showClosed(j.reason);
      else if (j.code === "bad_input") {
        if (j.field === "theme") $("eTheme").hidden = false; else if (j.field === "target") $("eTarget").hidden = false;
        else notice("入力を確かめてください。");
      } else {
        if (j.remaining) st.remaining = j.remaining;
        if (["limit_scripts", "budget_total", "budget_daily"].includes(j.code)) showLimit(MSG[j.code]);
        else notice(MSG[j.code] || MSG.gen_failed);
      }
    } catch { notice(MSG.net); }
    finally { clearInterval(timer); st.busy = false; $("progress").hidden = true; render(); }
  }
  function updateBarBusy() { $("need").textContent = WAIT; }

  function turnstileToken() {
    return new Promise((res) => {
      const d = document.createElement("div"); document.body.appendChild(d);
      window.turnstile.render(d, { sitekey: st.sitekey, callback: (t) => { d.remove(); res(t); } });
    });
  }

  // ヒーローの2つの入口。台本作成は手順1へ、動画編集はパソコンなら編集画面を開く(台本なしで字幕を手入力)。
  // スマホ・タブレットは同じ位置・同じ大きさのカードに「パソコンからご利用ください」を出す
  function entries() {
    $("entryScript").addEventListener("click", () => {
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      $("s1").scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    });
    const ev = $("entryVideo");
    if (window.VIDEO.canEdit) { ev.addEventListener("click", () => window.VIDEO.open("")); return; }
    const d = document.createElement("div"); d.id = "entryVideo"; d.className = "entry-card off";
    const art = document.createElement("span"); art.className = "en-art"; art.appendChild(document.querySelector("#pcOnly .ill").cloneNode(true));
    const t = document.createElement("span"); t.className = "en-t"; t.textContent = "動画編集";
    const n = document.createElement("span"); n.className = "en-s"; n.append("パソコンから", document.createElement("wbr"), "ご利用ください");
    d.append(art, t, n); ev.replaceWith(d);
  }

  async function init() {
    if (!token && !DEMO) return showClosed();
    let j;
    if (DEMO) j = await window.DEMO.session();
    else {
      try { const r = await fetch(API + "/api/session?t=" + encodeURIComponent(token), { cache: "no-store" }); j = await r.json(); }
      catch { return showClosed(); }
    }
    if (!j || !j.ok) return showClosed(j && j.reason);
    st.catalog = j.catalog; st.remaining = j.remaining; st.sitekey = j.turnstile_sitekey || null;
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
    entries();
    $("app").hidden = false;
    if (DEMO) {
      $("demoTag").hidden = false; $("demoReset").hidden = false;
      $("demoReset").addEventListener("click", () => { window.DEMO.reset(); location.reload(); });
    }
    // 動画の書き出し回数: デモは端末内(localStorage)、本番はサーバの動画枠で数える
    window.VIDEO.init({
      remaining: () => st.remaining.videos || 0,
      consume: async () => {
        const j = DEMO ? await window.DEMO.video()
          : await fetch(API + "/api/video", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ t: token }) }).then((r) => r.json()).catch(() => null);
        if (!j) return { ok: false, code: "net" };
        if (j.remaining) st.remaining = j.remaining;
        if (!j.ok && j.code === "closed") showClosed(j.reason);
        return j;
      },
    });
    render();
    if (st.remaining.scripts <= 0) showLimit(MSG.limit_scripts);
    ["theme", "target"].forEach((i) => $(i).addEventListener("input", () => { updateBar(); savePrefs(); }));
    $("go").addEventListener("click", () => { if (st.busy) return; if (need()) toMissing(); else generate(); });
    $("moreTypes").addEventListener("click", () => { st.allTypes = true; render(); const c = $("types").querySelectorAll(".chip")[TYPES_SHOWN]; if (c) c.focus({ preventScroll: true }); });
    $("edit").addEventListener("click", () => { st.editing = true; $("app").classList.add("editing"); $("summary").hidden = true; updateBar(); $("s1").scrollIntoView({ behavior: "auto", block: "start" }); });
    $("copyAll").addEventListener("click", () => copy(st.scripts.map((s) => s.body).join("\n\n\n"), $("copyAll")));
    $("copyUrl").addEventListener("click", () => copy(location.href, $("copyUrl")));
    $("again").addEventListener("click", () => { st.scripts = []; st.editing = false; $("video").hidden = true; $("results").hidden = true; $("summary").hidden = true; $("app").classList.remove("done", "editing"); render(); window.scrollTo({ top: 0, behavior: "auto" }); });
  }
  init();
})();
