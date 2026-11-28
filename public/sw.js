// Offline cache - network first for the page, cache first for hashed assets
// The page is precached at install with every asset it links : an app
// installed then opened offline at once still starts
const PREFIXE = "saga-";
const CACHE = (PREFIXE + "v3");
const COQUILLE = ["./", "manifest.webmanifest", "icone.svg", "icone-192.png", "icone-512.png"];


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

// Caches of older versions of this worker go. Another app on the same origin is left alone
async function activer()
{
    const anciens = (await caches.keys()).filter((k) => { return k.startsWith(PREFIXE) && k !== CACHE; });
    await Promise.all(anciens.map((k) => { return caches.delete(k); }));
    await self.clients.claim();
}

self.addEventListener("install", (e) => { e.waitUntil(installer()); });
self.addEventListener("activate", (e) => { e.waitUntil(activer()); });


// New bundles first, then the page, old bundles last : a cut halfway leave the
// previous version whole (démarrage hors ligne)
async function adopter(html)
{
    const cache = await caches.open(CACHE);
    const actuels = assetsDe(html);
    const deja = await Promise.all(actuels.map((url) => { return cache.match(url); }));
    await cache.addAll(actuels.filter((_, i) => { return !deja[i]; }));
    await cache.put("./", new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
    const garder = new Set(actuels);
    const perimes = (await cache.keys()).filter((req) => { return req.url.includes("/assets/") &&
                                                          !garder.has(req.url); });
    await Promise.all(perimes.map((req) => { return cache.delete(req); }));
}


// An HTTP error or a failed fetch both fall back on the stored page
async function page(e)
{
    let resp;
    try
    {
        resp = await fetch(e.request);
    }
    catch (err)
    {
        const deja = await enCache("./");
        if (deja)
        {
            return deja;
        }
        throw err;
    }
    if (!resp.ok)
    {
        return (await enCache("./")) ?? resp;
    }
    const html = await resp.clone().text();
    e.waitUntil(adopter(html).catch((err) => { console.warn("Saga : nouvelle version pas encore en cache", err); }));
    return resp;
}


// Store the copy under waitUntil because the worker can be stopped before it finishes
function ranger(e, resp)
{
    e.waitUntil(caches.open(CACHE).then((c) => { return c.put(e.request, resp); }));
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
