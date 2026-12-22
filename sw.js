// Pagewise service worker: shows pictures and PDFs kept in your Google Drive.
// The page asks for  _blob/<id>  and this fetches the file from Drive (and keeps a copy for speed).
const CACHE = 'pw-blobs-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pagewise-drive', 1);
    r.onupgradeneeded = () => { const d = r.result; ['kv', 'amap', 'docs'].forEach(n => { if (!d.objectStoreNames.contains(n)) d.createObjectStore(n); }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function iget(store, key) { const d = await idb(); return new Promise(res => { const q = d.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); }
async function iset(store, key, val) { const d = await idb(); return new Promise(res => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = () => res(); t.onerror = () => res(); }); }

async function token() {
  for (let i = 0; i < 60; i++) {            // wait up to 30 s for the page to sign in again
    const t = await iget('kv', 'token');
    if (t && t.exp - Date.now() > 30000) return t.t;
    await new Promise(r => setTimeout(r, 500));
  }
  return null;
}

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  const m = u.pathname.match(/\/_blob\/([A-Za-z0-9_-]{1,64})$/);
  if (!m) return;
  e.respondWith(serve(u.pathname, m[1]));
});

async function serve(key, id) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const t = await token();
  if (!t) return new Response('Sign in to Google Drive first', { status: 401 });
  let did = await iget('amap', id);
  if (!did) {
    const q = encodeURIComponent(`appProperties has { key='a' and value='${id}' } and trashed=false`);
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`, { headers: { Authorization: 'Bearer ' + t } });
    const j = r.ok ? await r.json() : {};
    did = j.files && j.files[0] && j.files[0].id;
    if (!did) return new Response('Not found', { status: 404 });
    await iset('amap', id, did);
  }
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${did}?alt=media`, { headers: { Authorization: 'Bearer ' + t } });
  if (!r.ok) return new Response('Could not load from Drive', { status: r.status });
  const blob = await r.blob();
  const res = new Response(blob, { headers: { 'Content-Type': r.headers.get('Content-Type') || blob.type || 'application/octet-stream' } });
  try { await cache.put(key, res.clone()); } catch (e) {}
  return res;
}
