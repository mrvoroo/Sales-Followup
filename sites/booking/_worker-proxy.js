// Cloudflare Worker for book.magmafyogp.com: serves sites/booking straight from the GitHub repo (a push updates the page within 5 minutes).
const BASE = 'https://raw.githubusercontent.com/mrvoroo/Sales-Followup/main/sites/booking';
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', webp: 'image/webp', png: 'image/png' };
export default {
  async fetch(request) {
    let path = new URL(request.url).pathname;
    if (path === '/' || !/\.(html|js|webp|png)$/.test(path) || path.includes('_worker')) path = '/index.html';
    const r = await fetch(BASE + path, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!r.ok) return new Response('Not found', { status: 404 });
    const ext = path.split('.').pop();
    return new Response(r.body, { headers: { 'content-type': TYPES[ext], 'cache-control': ext === 'html' ? 'no-cache' : 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
  }
};
