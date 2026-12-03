// デモ版: DEMO_MODE が true のあいだはサーバを呼ばず、ブラウザの中の見本台本で動きます。
// 本番(Cloudflare Pages に静的フロントと /api を同居させる構成)では DEMO_MODE を false にします。
// API_BASE は空(=同じオリジンの /api を相対で呼ぶ)が既定。別のサーバを呼ぶときだけ URL を入れます。
window.APP_CONFIG = { API_BASE: "", DEMO_MODE: true };
