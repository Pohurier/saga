import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { etatDepuis, etatVide } from "../src/core/etat";
import { versJour } from "../src/core/dates";

const CLE = "saga-etat-v1";

// In-memory localStorage mock - plein throws like a full quota
// and sauf lists the keys still accepted
function stockage(depart: Record<string, string>, plein = false, sauf: string[] = [])
{
    const m = new Map(Object.entries(depart));
    const s = {
        getItem: (k: string) => { return m.get(k) ?? null; },
        setItem: (k: string, v: string) =>
        {
            if (plein && !sauf.includes(k))
            {
                throw new DOMException("quota", "QuotaExceededError");
            }
            m.set(k, v);
        },
        removeItem: (k: string) => { m.delete(k); },
    };
    vi.stubGlobal("localStorage", s);
    return m;
}

// The eye breaks recorded. A surprise bonus may ride along, drawn 1 time in 12
function yeux(entrees: { type: string }[]): number
{
    return entrees.filter((e) => { return e.type === "yeux"; }).length;
}

async function magasin()
{
    vi.resetModules();
    return import("../src/ui/store");
}

// Freeze the clock at noon on a fixed day because a run across midnight would give the
// store and the test 2 different days
const MIDI = new Date(2026, 10, 25, 12);
const jour = versJour(MIDI);


// WARN : the offline path (navigator.onLine, the "online" event) and the midnight redraw
// aren't driven here, only the check of the built app goes through them
describe("store", () =>
{
    beforeEach(() =>
    {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(MIDI);
    });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it("sets an unreadable backup aside before writing anything", async () =>
    {
        const casse = '{"version": 1, "entrees": [{"id": "x"';
        const m = stockage({ [CLE]: casse });
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        const cote = [...m.keys()].find((k) => { return k.startsWith(`${CLE}-illisible-`); });
        expect(cote).toBeDefined();
        expect(m.get(cote!)).toBe(casse);
    });

    it("leaves a newer version's state in place and writes nothing over it", async () =>
    {
        const futur = JSON.stringify({ version: 2, entrees: [{ id: "x" }], pesees: [{ date: jour, poids: 90 }] });
        const m = stockage({ [CLE]: futur });
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        expect(m.get(CLE)).toBe(futur);
        expect([...m.keys()]).toEqual([CLE]);
    });

    it("writes nothing at all when the unreadable backup can't be set aside", async () =>
    {
        const futur = '{"version": 1, "entrees": [';
        const m = stockage({ [CLE]: futur }, true);
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        expect(m.get(CLE)).toBe(futur);
        expect(yeux(s.lireEtat().entrees)).toBe(1);
    });

    it("keeps the change in memory and goes on when storage is full", async () =>
    {
        stockage({}, true);
        const s = await magasin();
        // A throw here fails the test by itself
        s.noter({ type: "yeux", date: jour });
        expect(yeux(s.lireEtat().entrees)).toBe(1);
    });

    it("merges what another tab wrote instead of overwriting it", async () =>
    {
        const m = stockage({});
        const a = await magasin();
        a.noter({ type: "yeux", date: jour });
        // Tab B reads the same storage, records an outing in its état and writes it back
        const b = JSON.parse(m.get(CLE)!);
        b.entrees.push({ id: "zz-autre-onglet", type: "dehors", minutes: 30, date: jour, heure: "07:00", xp: 0, or: 0,
                         gainEcran: 0, domaine: "esprit" });
        m.set(CLE, JSON.stringify(b));
        a.noter({ type: "pomodoro", date: jour });
        const ecrit = JSON.parse(m.get(CLE)!);
        const types = ecrit.entrees.map((e: { type: string }) => { return e.type; });
        expect(types).toContain("yeux");
        expect(types).toContain("dehors");
        expect(types).toContain("pomodoro");
    });

    it("leaves alone the same state written back by another tab in another key order", async () =>
    {
        const m = stockage({});
        const a = await magasin();
        // Started empty : the settings stamp, then the tombstone, land after the keys of a new state
        a.muter((e) => { return { ...e, reglages: { ecranBase: 30 }, reglagesMaj: 1 }; });
        a.sauverPesee({ date: jour, poids: 90 });
        a.supprimer(a.lireEtat().entrees.find((e) => { return e.type === "pesee"; })!.id);
        const relu = JSON.stringify(etatDepuis(m.get(CLE)!, jour, true));
        expect(relu).not.toBe(m.get(CLE));
        m.set(CLE, relu);
        a.surStockage(CLE);
        expect(m.get(CLE)).toBe(relu);
    });

    it("deletes the weigh-in record with its line, and a new one recreates the line", async () =>
    {
        stockage({ [CLE]: JSON.stringify(etatVide(jour)) });
        const s = await magasin();
        s.sauverPesee({ date: jour, poids: 90 });
        const ligne = s.lireEtat().entrees.find((e) => { return e.type === "pesee"; })!;
        s.supprimer(ligne.id);
        expect(s.lireEtat().pesees).toEqual([]);
        expect(s.lireEtat().peseesRetirees?.[0].date).toBe(jour);
        s.sauverPesee({ date: jour, poids: 89.5 });
        expect(s.lireEtat().pesees).toHaveLength(1);
        expect(s.lireEtat().entrees.filter((e) => { return e.type === "pesee"; })).toHaveLength(1);
    });

    it("keeps the chore cap after deleting part of the cumul", async () =>
    {
        stockage({});
        const s = await magasin();
        s.noter({ type: "tache", date: jour, quoi: "menage", minutes: 10, heure: "08:00" });
        s.noter({ type: "tache", date: jour, quoi: "menage", minutes: 20, heure: "09:00" });
        s.supprimer(s.lireEtat().entrees.find((e) => { return e.type === "tache" && e.heure === "08:00"; })!.id);
        s.noter({ type: "tache", date: jour, quoi: "menage", minutes: 10, heure: "10:00" });
        let xp = 0;
        let ecran = 0;
        for (const e of s.lireEtat().entrees)
        {
            if (e.type === "tache")
            {
                xp += e.xp;
                ecran += e.gainEcran;
            }
        }
        expect(xp).toBe(25);
        // The 10 screen minutes of the threshold move to the line left, never lost for the day
        expect(ecran).toBe(10);
    });

    it("reads a weigh-in another tab noted before saving this one", async () =>
    {
        const m = stockage({});
        const a = await magasin();
        a.noter({ type: "yeux", date: jour });
        // Tab B notes the day's weigh-in, tab A hasn't heard of it yet
        const b = JSON.parse(m.get(CLE)!);
        b.entrees.push({ id: "zz-b", type: "pesee", date: jour, heure: "07:00", xp: 5, or: 0, gainEcran: 0,
                         domaine: "corps" });
        b.pesees.push({ date: jour, poids: 90, maj: 1 });
        m.set(CLE, JSON.stringify(b));
        a.sauverPesee({ date: jour, poids: 89.5 });
        expect(a.lireEtat().entrees.filter((e) => { return e.type === "pesee"; })).toHaveLength(1);
        expect(a.lireEtat().pesees[0].poids).toBe(89.5);
    });

    it("lets the browser take a pasted number with spaces around, as nombre() does", async () =>
    {
        const { MOTIF_NOMBRE, nombre } = await import("../src/ui/composants");
        // The browser anchors a pattern on the whole value, spaces included
        const motif = new RegExp(`^(?:${MOTIF_NOMBRE})$`, "v");
        for (const v of [" 78,4", "78,4 ", "78.4", "15"])
        {
            expect([motif.test(v), nombre(v) !== undefined]).toEqual([true, true]);
        }
        expect(motif.test("7 8")).toBe(false);
    });

    it("takes a comeback bonus back with the line that earned it", async () =>
    {
        stockage({});
        const s = await magasin();
        s.noter({ type: "pesee", date: "2026-11-23" });
        s.noter({ type: "pesee", date: jour });
        const bonus = () => { return s.lireEtat().entrees.filter((e) => { return e.type === "bonus"
            && e.cle.startsWith("rattrapage:"); }); };
        expect(bonus()).toHaveLength(1);
        s.supprimer(s.lireEtat().entrees.find((e) => { return e.type === "pesee" && e.date === jour; })!.id);
        expect(bonus()).toEqual([]);
    });

    it("sends a merged backup at the next sync", async () =>
    {
        // Timers stopped : the pending sync fires only when the test moves the clock
        vi.useFakeTimers({ now: MIDI });
        // Stub navigator.onLine because Node leaves it undefined and looks offline
        vi.stubGlobal("navigator", { onLine: true });
        const appels: string[] = [];
        vi.stubGlobal("fetch", vi.fn(async (adresse: string, init?: RequestInit) =>
        {
            const url = new URL(adresse);
            appels.push(`${init?.method ?? "GET"} ${url.pathname}`);
            if (url.pathname === "/repos/compte/donnees")
            {
                return new Response(JSON.stringify({ private: true }));
            }
            return init?.method === "PUT" ? new Response("{}")
                : new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }));
        const e = { ...etatVide(jour), sync: { jeton: "jeton-de-test", depot: "compte/donnees", branche: "main",
                                              profil: "alice", cheminEtat: "data/saga/alice.json", cheminCsv: "" } };
        stockage({ [CLE]: JSON.stringify(e) });
        const s = await magasin();
        // Whatever the opening did is out of the count : only the merged backup's own sync is looked at
        await vi.advanceTimersByTimeAsync(60_000);
        appels.length = 0;
        s.remplacer(s.lireEtat(), "Sauvegarde fusionnée");
        expect(s.synchroAEnvoyer()).toBe(true);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(appels).toContain("PUT /repos/compte/donnees/contents/data/saga/alice.json");
    });

    it("sets a damaged state aside without its token, parsable or not", async () =>
    {
        for (const casse of ['{"version": 1, "sync": {"jeton": "secret-31337", "depot": "a/b"}, "entrees": [{"id"',
                             '{"version": 1, "sync": {"jeton": "secret-31337", "depot": "a/b"}}'])
        {
            const m = stockage({ [CLE]: casse });
            await magasin();
            const cote = [...m.keys()].find((k) => { return k.startsWith(`${CLE}-illisible-`); })!;
            expect(m.get(cote)).not.toContain("secret-31337");
            expect(m.get(cote)).toContain("a/b");
        }
    });

    it("sets aside what another tab damaged, never a newer version's state", async () =>
    {
        const m = stockage({});
        const a = await magasin();
        a.noter({ type: "yeux", date: jour });
        m.set(CLE, JSON.stringify({ version: 2, entrees: [] }));
        a.surStockage(CLE);
        expect([...m.keys()].some((k) => { return k.includes("-illisible-"); })).toBe(false);

        const n = stockage({});
        const b = await magasin();
        b.noter({ type: "yeux", date: jour });
        n.set(CLE, '{"version": 1, "sync": {"jeton": "secret-31337"}, "entrees": [');
        b.surStockage(CLE);
        const cote = [...n.keys()].find((k) => { return k.includes("-illisible-"); });
        expect(cote).toBeDefined();
        expect(n.get(cote!)).not.toContain("secret-31337");
    });

    it("unticks the step when its journal line is deleted", async () =>
    {
        const e = { ...etatVide(jour), projets: [{ id: "p", titre: "Article", domaine: "forge" as const,
                                                   etapes: [{ id: "s", titre: "Intro" }] }] };
        stockage({ [CLE]: JSON.stringify(e) });
        const s = await magasin();
        s.muter((x) => { return { ...x, projets: [{ ...x.projets[0], etapes: [{ id: "s", titre: "Intro",
            faite: jour }] }] }; });
        s.noter({ type: "etape", date: jour, projet: "p", etape: "s" });
        const ligne = s.lireEtat().entrees.find((x) => { return x.type === "etape"; })!;
        s.supprimer(ligne.id);
        const etape = s.lireEtat().projets[0].etapes[0];
        expect("faite" in etape).toBe(false);
        expect(etape.titre).toBe("Intro");
    });

    it("merges another tab's lines into any change, not only a new journal line", async () =>
    {
        const m = stockage({});
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        const b = JSON.parse(m.get(CLE)!);
        b.entrees.push({ id: "zz-b", type: "dehors", minutes: 30, date: jour, heure: "07:00", xp: 0, or: 0,
                         gainEcran: 0, domaine: "esprit" });
        m.set(CLE, JSON.stringify(b));
        s.muter((x) => { return { ...x, reglages: { ecranBase: 30 }, reglagesMaj: 1 }; });
        const ecrit = JSON.parse(m.get(CLE)!);
        expect(ecrit.entrees.some((x: { id: string }) => { return x.id === "zz-b"; })).toBe(true);
    });

    it("counts a chore against the minutes another tab just recorded", async () =>
    {
        const m = stockage({});
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        // Tab B records 10 minutes of chores behind this tab's back
        const b = JSON.parse(m.get(CLE)!);
        b.entrees.push({ id: "zz-b", type: "tache", quoi: "menage", minutes: 10, date: jour, heure: "07:00", xp: 10,
                         or: 5, gainEcran: 10, domaine: "foyer" });
        m.set(CLE, JSON.stringify(b));
        s.noter({ type: "tache", date: jour, quoi: "menage", minutes: 10, heure: "09:00" });
        const ici = s.lireEtat().entrees.find((e) => { return e.type === "tache" && e.id !== "zz-b"; })!;
        expect([ici.xp, ici.gainEcran]).toEqual([0, 0]);
    });

    it("opens again a closed project whose step line is deleted, without its closing reward", async () =>
    {
        const e = { ...etatVide(jour), projets: [{ id: "p", titre: "Article", domaine: "forge" as const, clos: jour,
                                                   etapes: [{ id: "s", titre: "Intro", faite: jour }] }] };
        stockage({ [CLE]: JSON.stringify(e) });
        const s = await magasin();
        s.noter({ type: "etape", date: jour, projet: "p", etape: "s" });
        s.noter({ type: "projet_clos", date: jour, projet: "p" });
        s.supprimer(s.lireEtat().entrees.find((x) => { return x.type === "etape"; })!.id);
        expect(s.lireEtat().projets[0].clos).toBeUndefined();
        expect(s.lireEtat().entrees.some((x) => { return x.type === "projet_clos"; })).toBe(false);
    });

    it("unticks a shared step whose journal line is deleted", async () =>
    {
        const coche = { profil: "alice", faite: jour, maj: 1 };
        const sync = { jeton: "jeton-de-test", depot: "compte/donnees", branche: "main", auto: false,
                       cheminEtat: "data/saga/alice.json", cheminCsv: "" };
        const e = { ...etatVide(jour), profil: "alice", sync, communs: [{ depot: "compte/donnees#main", id: "p",
            titre: "Potager", domaine: "esprit", maj: 1,
            etapes: [{ id: "s", titre: "Semer", maj: 1, coches: [coche, { ...coche, profil: "bob" }] }] }] };
        stockage({ [CLE]: JSON.stringify(e) });
        const s = await magasin();
        const lignes = () => { return s.lireEtat().entrees.filter((x) => { return x.type === "etape"; }); };
        s.muter((x) => { return x; });
        expect(lignes()).toHaveLength(1);
        s.supprimer(lignes()[0].id);
        expect(lignes()).toHaveLength(0);
        const coches = s.lireEtat().communs![0].etapes[0].coches;
        expect(coches.map((c) => { return c.faite; })).toEqual([undefined, jour]);
    });

    it("plans another sync for a reward the sync itself brought, then stops", async () =>
    {
        const ferme = { version: 1, id: "p", titre: "Potager", domaine: "esprit", maj: 1, etapes: [{ id: "s",
            titre: "Semer", maj: 1, coches: [{ profil: "alice", faite: jour, maj: 1 }] }], cloture: { jour, maj: 2 } };
        const fichiers = new Map([["data/saga/communs/p.json", JSON.stringify(ferme)]]);
        vi.stubGlobal("fetch", async (adresse: string, init?: RequestInit) =>
        {
            const chemin = new URL(adresse).pathname.split("/contents/")[1];
            const rendre = (x: unknown, status = 200) => { return new Response(JSON.stringify(x), { status }); };
            if (init?.method === "PUT")
            {
                fichiers.set(chemin, atob(JSON.parse(String(init.body)).content));
                return rendre({});
            }
            const f = fichiers.get(chemin);
            if (chemin === "data/saga/communs")
            {
                return rendre([{ type: "file", name: "p.json", sha: "x" }]);
            }
            return chemin && f === undefined ? rendre({}, 404)
                : rendre(chemin ? { type: "file", sha: "x", encoding: "base64", content: btoa(f!) } : { private: true });
        });
        vi.stubGlobal("navigator", { onLine: true });
        const sync = { jeton: "jeton-de-test", depot: "compte/donnees", branche: "main", profil: "alice",
                       cheminEtat: "data/saga/alice.json", cheminCsv: "" };
        stockage({ [CLE]: JSON.stringify({ ...etatVide(jour), profil: "alice", sync }) });
        const s = await magasin();
        await s.synchroniserMaintenant();
        expect(s.lireEtat().entrees.map((x) => { return x.xp; })).toContain(60);
        expect(s.synchroAEnvoyer()).toBe(true);
        await s.synchroniserMaintenant();
        expect(fichiers.get("data/saga/alice.json")).toContain("commun:p");
        expect(s.synchroAEnvoyer()).toBe(false);
    });

    it("writes back a line a concurrent write dropped, once the storage event comes", async () =>
    {
        const m = stockage({});
        const s = await magasin(); 
        s.noter({ type: "pomodoro", date: jour });
        // Tab B overwrote storage from a stale read while this tab still hold the line
        const b = { ...etatVide(jour), entrees: [{ id: "zz-b", type: "dehors", minutes: 30, date: jour, heure: "07:00",
                                                   xp: 0, or: 0, gainEcran: 0, domaine: "esprit" }] };
        m.set(CLE, JSON.stringify(b));
        s.surStockage(CLE);
        const types = JSON.parse(m.get(CLE)!).entrees.map((e: { type: string }) => { return e.type; });
        expect(types).toContain("pomodoro"); 
        expect(types).toContain("dehors");  
        // Verify no write-back loop when another tab writes identical data in another format
        const renvoi = JSON.stringify(JSON.parse(m.get(CLE)!), null, 1);
        m.set(CLE, renvoi);
        s.surStockage(CLE);
        expect(m.get(CLE)).toBe(renvoi);
    });


    it("never lets an old tab overwrite the state of a newer version", async () =>
    {
        const m = stockage({});
        const s = await magasin();
        s.noter({ type: "yeux", date: jour });
        const futur = JSON.stringify({ version: 2, entrees: [] });
        m.set(CLE, futur);
        s.noter({ type: "yeux", date: jour });
        expect(m.get(CLE)).toBe(futur);
    });

    it("keeps the pomodoro timer in memory when storage refuses it", async () =>
    {
        stockage({}, true);
        vi.resetModules();
        const t = await import("../src/ui/minuteur");
        t.ecrireMinuteur({ phase: "travail", debut: 1, duree: 25 });
        expect(t.lireMinuteur()).toMatchObject({ phase: "travail", debut: 1 });
    });

    it("reads a number only when the whole text is one", async () =>
    {
        const { nombre } = await import("../src/ui/composants");
        expect(nombre("2,5,0")).toBeUndefined();
        expect(nombre("2,5")).toBe(2.5);
        expect(nombre(" 70.4 ")).toBe(70.4);
        expect(nombre("12abc")).toBeUndefined();
    });
});
