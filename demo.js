// デモ版: サーバを呼ばずにブラウザの中だけで動かす(config.js の DEMO_MODE が true のとき)
// 台本はここで組み立てる短い見本の文面です。本番の生成とは別物です。
(() => {
  "use strict";
  const LIMIT = 10;
  const USED = "app:v1:demo-used";
  const VLIMIT = 2, VUSED = "app:v1:demo-videos"; // 動画の書き出し回数(この端末の中だけで数える)

  const POS = [{ id: "authority", label: "教える先生型" }, { id: "peer", label: "等身大の仲間型" }];
  const ALL = ["talk", "talk_emphasis", "personal", "tempo", "afreco", "afreco_screen", "afreco_zukai", "zukai", "text",
    "vlog_routine", "vlog_wrap", "vlog_work", "vlog_life", "vlog_afreco", "ranking", "compare", "story", "documentary",
    "interview", "ai_howto", "ai_insta", "tensaku", "skit", "spi_sign", "spi_kotodama"];
  const pick = (...ids) => ["omakase", ...ids];

  const catalog = {
    genres: [
      { id: "biji", label: "ビジ系", enabled: true, badge: null, positions: POS,
        placeholders: { theme: "例: 発信をはじめたい人向けのミニ講座", target: "例: 投稿が続かずに悩んでいる会社員" },
        types: pick("talk", "talk_emphasis", "personal", "tempo", "afreco", "afreco_screen", "afreco_zukai", "zukai", "text",
          "vlog_routine", "vlog_wrap", "vlog_work", "vlog_life", "vlog_afreco", "ranking", "compare", "story", "documentary",
          "interview", "ai_howto", "ai_insta", "tensaku") },
      { id: "spi", label: "スピ系", enabled: true, badge: null, positions: [],
        placeholders: { theme: "例: 季節の変わり目の気持ちの整え方", target: "例: なんとなく気分が沈みがちな人" },
        types: pick("talk", "personal", "tempo", "afreco", "afreco_zukai", "zukai", "text", "vlog_life", "vlog_afreco",
          "ranking", "spi_sign", "spi_kotodama") },
      { id: "ai", label: "AI系", enabled: true, badge: null, positions: POS,
        placeholders: { theme: "例: AIでメールの下書きを早くつくる方法", target: "例: 毎日の事務作業に追われている人" },
        types: pick("talk", "talk_emphasis", "tempo", "afreco", "afreco_screen", "afreco_zukai", "zukai", "text", "vlog_wrap",
          "vlog_afreco", "ranking", "compare", "ai_howto", "ai_insta", "tensaku") },
      { id: "ai_fukugyo", label: "AI副業系", enabled: true, badge: null, positions: POS,
        placeholders: { theme: "例: AIを使って小さく始める副業", target: "例: 本業のほかに何か始めたい人" },
        types: pick("talk", "talk_emphasis", "personal", "tempo", "afreco", "afreco_screen", "afreco_zukai", "zukai", "text",
          "vlog_routine", "vlog_wrap", "vlog_work", "vlog_afreco", "ranking", "compare", "story", "ai_howto", "ai_insta") },
      { id: "shop_life", label: "店舗・暮らし", enabled: true, badge: null, positions: [],
        placeholders: { theme: "例: 町の小さなパン屋の朝の限定メニュー", target: "例: 忙しい朝でもおいしく食べたい人" },
        types: pick("talk", "talk_emphasis", "personal", "tempo", "afreco", "text", "vlog_routine", "vlog_wrap", "vlog_work",
          "vlog_life", "vlog_afreco", "ranking", "compare", "documentary", "interview", "skit") },
      { id: "other", label: "その他", enabled: true, badge: null, positions: [],
        placeholders: { theme: "例: 週末に楽しめる手づくりの小物", target: "例: 新しい趣味を探している人" },
        types: pick("talk", "talk_emphasis", "personal", "tempo", "afreco", "zukai", "text", "vlog_routine", "vlog_life",
          "vlog_afreco", "ranking", "compare", "story", "documentary", "interview", "skit") },
    ],
    types: [
      { id: "omakase", label: "おまかせ", desc: "3本か5本まとめて、型をまぜて", batch_only: true },
      { id: "talk", label: "トーク型", desc: "カメラに向かって話す" },
      { id: "talk_emphasis", label: "テロップ強調トーク型", desc: "話しながら大事な言葉を大きく" },
      { id: "personal", label: "本音パーソナル型", desc: "ひとり語りで本音を話す" },
      { id: "tempo", label: "テンポ型", desc: "文字がテンポよく切り替わる" },
      { id: "afreco", label: "アフレコ型", desc: "映像に声をのせて語る" },
      { id: "afreco_screen", label: "画面操作アフレコ型", desc: "スマホ・PC画面を見せて解説" },
      { id: "afreco_zukai", label: "アフレコ図解型", desc: "図を見せながら声で解説" },
      { id: "zukai", label: "図解型", desc: "1画面1メッセージの図で見せる" },
      { id: "text", label: "テキスト型", desc: "音なしでも読める文字だけ" },
      { id: "vlog_routine", label: "1日ルーティンVlog型", desc: "時刻つきで1日の流れを見せる" },
      { id: "vlog_wrap", label: "ノウハウ入りVlog型", desc: "日常の中でコツを渡す" },
      { id: "vlog_work", label: "仕事のリアルVlog型", desc: "作業や仕事の様子を見せる" },
      { id: "vlog_life", label: "暮らし×気づきVlog型", desc: "暮らしの中の気づきを" },
      { id: "vlog_afreco", label: "Vlog風アフレコ型", desc: "最初のひとことで引くVlog風" },
      { id: "ranking", label: "ランキング型", desc: "順位で紹介、1位は最後" },
      { id: "compare", label: "比較型", desc: "AとB、ビフォーアフター" },
      { id: "story", label: "どん底ストーリー型", desc: "落ちた所から上がる物語" },
      { id: "documentary", label: "密着ドキュメンタリー型", desc: "1日密着・裏側を見せる" },
      { id: "interview", label: "インタビュー型", desc: "お客さま・仲間に聞く" },
      { id: "ai_howto", label: "AIノウハウ型", desc: "AIの使い方を手順で" },
      { id: "ai_insta", label: "AI×インスタ運用型", desc: "AIでインスタを回すコツ" },
      { id: "tensaku", label: "添削型", desc: "よくある例を直して見せる" },
      { id: "skit", label: "寸劇型", desc: "2役のやり取りで見せる" },
      { id: "spi_sign", label: "実はサイン型", desc: "「この出来事、実は…」" },
      { id: "spi_kotodama", label: "言葉・おまじない型", desc: "今夜ひとことだけ" },
    ].map((t) => ({ batch_only: false, ...t })),
    counts: [{ n: 1, label: "1本" }, { n: 3, label: "1週間分(3本)" }, { n: 5, label: "1週間分(5本)" }],
  };

  // 型ごとの見本(本文のみ)。{T}=テーマ {W}=届けたい相手 {I}=出だしのひとこと
  const BODY = {
    talk: "{I}\n{W}に、今日は{T}の話をします。\n大事なのは、最初の1歩を小さくすること。\nまずは今日、ひとつだけ試してみてください。\nできたら、コメントで教えてくださいね。",
    talk_emphasis: "{I}\n{T}で、いちばん大事なのは【続けられる形にすること】。\nがんばりすぎると、【3日で止まります】。\nだから、まずは【5分だけ】。\n{W}こそ、小さく始めてみてください。",
    personal: "今日は少しだけ、本音の話をさせてください。\n{T}のこと、うまくいかない日もありました。\nそれでも続けてきたのは、{W}の気持ちがわかるから。\n無理せず、自分のペースでいきましょう。",
    tempo: "{T}\n迷っている\n{W}へ\nやることは\nたったひとつ\n今日、試す\nそれだけ",
    afreco: "{I}\n{W}が、{T}でつまずきやすいところ。\nそれは、最初から完璧を目指してしまうこと。\n最初はお手本どおりでなくて大丈夫。\nまずは手を動かすところから始めてみましょう。",
    afreco_screen: "{T}のやり方を、画面で見せますね。\nまず、ここをタップします。\n次に、出てきた項目を選ぶだけ。\n最後に保存して完了です。\n{W}でも、3つの手順でできますよ。",
    afreco_zukai: "{T}を、図にするとこうなります。\n左が、よくあるやり方。\n右が、続けやすいやり方。\n違いは、1回の量を小さくしていること。\n{W}は、右から始めてみてください。",
    zukai: "{T}のポイント\n\n1つめ　小さく始める\n2つめ　毎日おなじ時間にやる\n3つめ　できたことを記録する\n\n{W}へ。まずは1つめから。",
    text: "{W}へ。\n{T}は、むずかしく考えなくて大丈夫。\n今日できることを、ひとつだけ。\n明日もまた、ひとつだけ。\nそれが、いちばんの近道です。",
    vlog_routine: "7:00　起きて、まずはお水を1杯\n9:00　{T}の準備をはじめる\n13:00　ひと休みして、外を歩く\n18:00　今日の振り返りをメモ\n{W}の毎日にも、取り入れやすい流れです。",
    vlog_wrap: "今日の朝、コーヒーを入れながら考えていたこと。\n{T}は、すき間時間でも進められます。\nコツは、やることを先に1行だけ書いておくこと。\n{W}にも、ぜひ試してほしいです。",
    vlog_work: "今日の仕事の様子を、少しだけお見せします。\n{T}の準備は、この時間にまとめてやっています。\n地味な作業ですが、ここがいちばん大事。\n{W}の参考になればうれしいです。",
    vlog_life: "窓をあけたら、少し風が冷たくなっていました。\nノートを開いて、{T}のことを書いてみる。\n書くと、気持ちがすっと整います。\n{W}も、今夜すこしだけ書いてみませんか。",
    vlog_afreco: "{I}\nそう思って始めた、{T}の1日。\n朝は、思ったより静かな時間でした。\n少しずつ、できることが増えていく。\n{W}にも、この感じが届きますように。",
    ranking: "{T}、やってよかったことランキング。\n第3位　道具を先にそろえたこと\n第2位　毎日の時間を決めたこと\n第1位　{W}向けに1つにしぼったこと\nあなたはどれから始めますか？",
    compare: "{T}、ビフォーとアフター。\nビフォー　なんとなく始めて、すぐ止まる。\nアフター　やることを1つ決めて、毎日続く。\n違いは、最初に決めたかどうかだけ。\n{W}は、今日ひとつ決めてみてください。",
    story: "{T}を始めたころ、何もうまくいきませんでした。\n続かない、反応もない、やめようかと思った日もあります。\nそれでも、やり方を小さく変えてみたら、少しずつ変わってきました。\nいま{W}が同じ場所にいるなら、まだ大丈夫です。",
    documentary: "朝いちばん、仕込みから1日が始まります。\n{T}の裏側には、見えない準備がたくさん。\nお昼すぎ、ようやくひと息。\n{W}に届けたくて、今日もここに立っています。",
    interview: "今日は、{T}について聞いてみました。\n「始めたきっかけは？」\n「最初は、ちょっとした興味からでした」\n「続けてよかったことは？」\n「毎日が少し楽しくなったことですね」\n{W}の参考になればうれしいです。",
    ai_howto: "{T}、AIを使うとこうなります。\n手順1　やりたいことを短く書く\n手順2　出てきた下書きを読む\n手順3　自分の言葉に直して仕上げる\n{W}でも、今日から使えます。",
    ai_insta: "{T}の投稿づくり、AIに手伝ってもらっています。\nネタ出しはAI、最後の言葉選びは自分。\nこの分け方にしてから、投稿が続くようになりました。\n{W}にも、おすすめのやり方です。",
    tensaku: "{T}で、よくある書き方。\n「いろいろ試してみました」\nこれを、こう直します。\n「3日間、朝だけ試してみました」\n具体的にすると、{W}にも伝わりやすくなります。",
    skit: "A「{T}って、むずかしそう…」\nB「最初はみんなそう思うよ」\nA「何からやればいいの？」\nB「今日ひとつだけ、やってみるの」\nA「それならできるかも」\n{W}も、まずはひとつから。",
    spi_sign: "{I}\n{T}が、ふと気になるとき。\nそれは、心が少し休みたがっているサインかもしれません。\n深呼吸をひとつ。\n{W}に、やさしい時間が訪れますように。",
    spi_kotodama: "今夜は、このひとことだけ。\n「わたしは、わたしのペースでいい」\n{T}のことで迷った日も、この言葉を思い出してください。\n{W}へ、おやすみなさい。",
  };
  const INTRO = {
    authority: "今日は、知っておくと楽になる話です。",
    peer: "わたしも最初は、同じところで迷っていました。",
    none: "ちょっとだけ、聞いてください。",
  };

  const used = () => { const n = parseInt(localStorage.getItem(USED) || "0", 10); return Number.isFinite(n) && n > 0 ? Math.min(n, LIMIT) : 0; };
  const vused = () => { const n = parseInt(localStorage.getItem(VUSED) || "0", 10); return Number.isFinite(n) && n > 0 ? Math.min(n, VLIMIT) : 0; };
  const remaining = () => ({ scripts: LIMIT - used(), videos: VLIMIT - vused() });
  const label = (id) => catalog.types.find((t) => t.id === id).label;
  const fill = (s, v) => s.replace(/\{([TWI])\}/g, (_, k) => v[k]);
  const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);

  function make(type, v) { return { label: label(type), body: fill(BODY[type] || BODY.talk, v) }; }

  function generate(b) {
    const g = catalog.genres.find((x) => x.id === b.genre && x.enabled);
    if (!g || !g.types.includes(b.type)) return { ok: false, code: "bad_input" };
    const theme = clip(String(b.inputs.theme || "").trim(), 60), target = clip(String(b.inputs.target || "").trim(), 80);
    if (!theme) return { ok: false, code: "bad_input", field: "theme" };
    if (!target) return { ok: false, code: "bad_input", field: "target" };
    const count = [1, 3, 5].includes(b.count) ? b.count : 1;
    if (remaining().scripts < count) return { ok: false, code: "limit_scripts", remaining: remaining() };
    const v = { T: theme, W: target, I: INTRO[g.positions && g.positions.length ? b.position : "none"] || INTRO.none };
    let ids;
    if (b.type === "omakase") {
      const pool = g.types.filter((t) => t !== "omakase");
      const start = used() % pool.length;
      ids = Array.from({ length: count }, (_, i) => pool[(start + i * 2) % pool.length]);
    } else ids = Array(count).fill(b.type);
    const scripts = ids.map((id) => make(id, v));
    localStorage.setItem(USED, String(used() + count));
    return { ok: true, scripts, remaining: remaining() };
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.DEMO = {
    LIMIT, catalog,
    reset() { localStorage.removeItem(USED); localStorage.removeItem(VUSED); },
    async session() { return { ok: true, catalog, remaining: remaining(), script_limit: LIMIT }; },
    async generate(body) { await wait(1200); return generate(body); },
    async video() {
      if (vused() >= VLIMIT) return { ok: false, code: "limit_videos", remaining: remaining() };
      localStorage.setItem(VUSED, String(vused() + 1));
      return { ok: true, remaining: remaining() };
    },
  };
})();
