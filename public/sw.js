// Offline cache - network first for the page, cache first for hashed assets
// The page is precached at install with every asset it links : an app
// installed then opened offline at once still starts
// The scope is part of the name : 2 installs of Saga on one origin (/a/ and /b/) never purge each other
const PREFIXE = "saga-";
// Replaced at build by a fingerprint of the bundles and of this file (vite.config.ts)
const VERSION = "__BUILD__";
const CACHE = `${PREFIXE}${VERSION}-${self.registration.scope}`;
const COQUILLE = ["./", "manifest.webmanifest", "icone.svg", "icone-192.png", "icone-512.png", "icone-maskable-512.png",
                  "apple-touch-icon.png"];


// Hashed bundle files referenced by a build of index.html
function assetsDe(html)
{
    const trouves = new Set();
    for (const m of html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g))
        trouves.add(new URL(m[1], self.registration.scope).href);
    return [...trouves];
}

// Read only this app's cache to leave other apps of the same origin alone
async function enCache(req, options)
{
    const cache = await caches.open(CACHE);
    return cache.match(req, options);
}


// Same order as an update : what the page needs first, the page last. A cache name reused
// by a changed worker never ends up holding a page without its bundles
async function precacher()
{
    const resp = await fetch("./", { cache: "no-store" });
    if (!resp.ok)
    {
        throw new Error(`page ${resp.status}`);
    }
    const html = await resp.text();
    const cache = await caches.open(CACHE);
    await cache.addAll(COQUILLE.filter((x) => { return x !== "./"; }));
    await adopter(html);
}


// A failed precache fails the install. The browser then keeps the previous worker and its whole
// cache, and tries again at the next visit. Taking over half-filled would delete the last working copy
async function installer()
{
    await precacher();
    await self.skipWaiting();
}

// Caches of older versions of this same install go. Other apps and other scopes are left alone
async function activer()
{
    const anciens = (await caches.keys()).filter((k) =>
    {
        const ancienNom = /^saga-v\d+$/.test(k);
        return k !== CACHE && (ancienNom || (k.startsWith(PREFIXE) && k.endsWith(`-${self.registration.scope}`)));
    });
    await Promise.all(anciens.map((k) => { return caches.delete(k); }));
    await self.clients.claim();
}

self.addEventListener("install", (e) => { e.waitUntil(installer()); });
self.addEventListener("activate", (e) => { e.waitUntil(activer()); });


// Adoptions run one at a time. 2 navigations getting 2 builds during a publication would each
// purge the other's bundles. In the queue the last one wins whole
let file = Promise.resolve();

function adopter(html)
{
    const suite = file.then(() => { return adopterSeul(html); });
    file = suite.catch(() => { return undefined; });
    return suite;
}

// New bundles first, then the page, old bundles last : a cut halfway leave the
// previous version whole (démarrage hors ligne)
async function adopterSeul(html)
{
    const cache = await caches.open(CACHE);
    const actuels = assetsDe(html);
    const deja = await Promise.all(actuels.map((url) => { return cache.match(url); }));
    await cache.addAll(actuels.filter((_, i) => { return !deja[i]; }));
    // Nothing is deleted here : each build has its own cache, the next worker's activation
    // drops the whole previous one. A newr page met before its worker only adds a few files
    await cache.put("./", new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
}


// A weak signal (one bar in the metro) waits this long before the stored page is shown
const ATTENTE_RESEAU = 4000;

// The page fetched, and a newer build adopted for the next opening. Revalidated : the host keeps
// a page 10 minutes in the HTTP cache. Rebuilt from the url : a request in navigate mode may
// refuse new options
async function pageReseau(e)
{
    const resp = await fetch(new Request(e.request.url, { cache: "no-cache", credentials: "same-origin" }));
    // Only the app's own page becomes the offline page. A manifest or an icon opened in a tab
    // under the scope must not be served in its place
    const chemin = new URL(e.request.url).pathname;
    const racine = new URL(self.registration.scope).pathname;
    const page = chemin === racine || chemin === racine + "index.html";
    if (resp.ok && page && (resp.headers.get("content-type") ?? "").includes("text/html"))
    {
        // Serve the page right away and cache its bundles in the background while
        // page() keeps the event open for waitUntil
        e.waitUntil(resp.clone().text().then(adopter).catch((err) =>
        {
            console.warn("Saga : nouvelle version pas encore en cache", err);
        }));
    }
    return resp;
}

// An HTTP error, a failed fetch or a network too slow all fall back on the stored page
async function page(e)
{
    const deja = await enCache("./");
    const reseau = pageReseau(e);
    // Whatever wins the race, the fetch goes on to its end and stores the next build
    e.waitUntil(reseau.catch(() => { return undefined; }));
    if (!deja)
    {
        return reseau;
    }
    const delai = new Promise((resoudre) => { setTimeout(() => { resoudre(null); }, ATTENTE_RESEAU); });
    const resp = await Promise.race([reseau.catch(() => { return null; }), delai]);
    return resp && resp.ok ? resp : deja;
}


// Store the copy under waitUntil because the worker can be stopped before it finishes
function ranger(e, resp)
{
    // Ignore quota errors here because the live response was already served
    e.waitUntil(caches.open(CACHE).then((c) => { return c.put(e.request, resp); }).catch((err) =>
    {
        console.warn("Saga : copie hors ligne refusée", err);
    }));
}

async function asset(e)
{
    const deja = await enCache(e.request);
    if (deja)
    {
        return deja;
    }
    const resp = await fetch(e.request);
    if (resp.ok)
    {
        ranger(e, resp.clone());
    }
    return resp;
}


async function autre(e)
{
    try
    {
        const resp = await fetch(e.request);
        if (resp.ok)
        {
            ranger(e, resp.clone());
            return resp;
        }
        return (await enCache(e.request, { ignoreSearch: true })) ?? resp;
    }
    catch (err)
    {
        const deja = await enCache(e.request, { ignoreSearch: true });
        if (deja)
        {
            return deja;
        }
        throw err;
    }
}

self.addEventListener("fetch", (e) =>
{
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== "GET" || url.origin !== location.origin)
    {
        return;
    }
    if (req.mode === "navigate")
    {
        e.respondWith(page(e));
    }
    else if (url.pathname.includes("/assets/"))
    {
        e.respondWith(asset(e));
    }
    else
    {
        e.respondWith(autre(e));
    }
});
