// Offline cache - network first for the page, cache first for hashed assets
// The page is precached at install with every asset it links : an app
// installed then opened offline at once still starts
const CACHE = "saga-v2";
const COQUILLE = ["./", "manifest.webmanifest", "icone.svg", "icone-192.png", "icone-512.png"];  


// Hashed bundle files referenced by a build of index.html
function assetsDe(html)
{
    const trouves = new Set();
    for (const m of html.matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g))
        trouves.add(new URL(m[1], self.registration.scope).href);
    return [...trouves];
}


// Keep the cache to the current build : older bundles are dropped once a
// fresh page has been fetchd
async function garderSeulement(cache, actuels)
{
    const garder = new Set(actuels);
    const perimes = (await cache.keys()).filter((req) => { return req.url.includes("/assets/") &&
                                                          !garder.has(req.url); });
    await Promise.all(perimes.map((req) => { return cache.delete(req); }));
}


async function precacher()
{
    const cache = await caches.open(CACHE);
    await cache.addAll(COQUILLE);
    const page = await cache.match("./");
    if (page)
    {
        await cache.addAll(assetsDe(await page.text()));
    }
}


async function installer()
{
    // A failed precache must not block the update, the fetch handler fills the gaps
    try
    {
        await precacher();
    }
    catch (err)
    {
        console.warn("Saga : précache incomplet, la page se remplira au fil des requêtes", err);
    }
    await self.skipWaiting();
}

// caches of an older version of this worker go, the current one takes the open pages
async function activer()
{
    const anciens = (await caches.keys()).filter((k) => { return k !== CACHE; });
    await Promise.all(anciens.map((k) => { return caches.delete(k); }));
    await self.clients.claim();
}

self.addEventListener("install", (e) => { e.waitUntil(installer()); });
self.addEventListener("activate", (e) => { e.waitUntil(activer()); });


// A copy put aside once the response has gone back to the page
function ranger(req, copie)
{
    caches.open(CACHE).then((c) => { return c.put(req, copie); });
}

async function pageReseau(req)
{
    const resp = await fetch(req);
    if (resp.ok)
    {
        const cache = await caches.open(CACHE);
        await cache.put("./", resp.clone());
        garderSeulement(cache, assetsDe(await resp.clone().text()));
    }
    return resp;
}


async function asset(req)
{
    const deja = await caches.match(req);
    if (deja)
    {
        return deja;
    }
    const resp = await fetch(req);
    if (resp.ok)
    {
        ranger(req, resp.clone());
    }
    return resp;
}


async function autre(req)
{
    try
    {
        const resp = await fetch(req);
        if (resp.ok)
        {
            ranger(req, resp.clone());
        }
        return resp;
    }
    catch (err)   
    {
        const deja = await caches.match(req, { ignoreSearch: true });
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
        e.respondWith(pageReseau(req).catch(() => { return caches.match("./"); }));
    }
    else if (url.pathname.includes("/assets/"))
    {
        e.respondWith(asset(req));
    }
    else
    {
        e.respondWith(autre(req));
    }
});
