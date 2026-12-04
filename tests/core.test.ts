import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entree, Etat } from "../src/core/types";
import { etatDepuis, etatVide } from "../src/core/etat";
import { fusionner, retirerPesee } from "../src/core/fusion";
import { rebaremer } from "../src/core/regles";
import { niveau } from "../src/core/bilan";
import { regler } from "../src/core/reglement";
import { cheminsDuProfil, completerCsv, destination, lireCsv, nouvelleDestination, profilValide,
        synchroniser } from "../src/core/sync";
import { urlApi, urlDepot } from "../src/core/github";
import { noter, pesees, bonus, deType, champ, fauxGithub, JETON, ENTETE, etatSynchro } from "./aides";


// XXX : the offline worker and the forms are checked in a real browser, outside this suite
// They'd belong here once a DOM runner is wanted as a dependency
describe("sync", () =>
{
    it("appends weigh-ins to the Snotra journal in order and reads it back", () =>
    {
        const csv = "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie\n"
                  + "2026-11-24,70.7,24.0,55.0,40.0,4.0,,,sure\n,,,,,,,,\n";
        const r = completerCsv(csv, [
            { date: "2026-11-26", poids: 70.9, fat: 24, eau: 55, muscles: 40.2, os: 4, maj: 1 },
            { date: "2026-11-24", poids: 99, maj: 1 },
        ]);
        expect(r.ajoutees).toEqual(["2026-11-26"]);
        expect(r.csv.split("\n")[2]).toBe("2026-11-26,70.9,24.0,55.0,40.2,4.0,,,appli");
        expect(r.csv.startsWith("date,")).toBe(true);
        expect(champ(lireCsv(r.csv), "date")).toEqual(["2026-11-24", "2026-11-26"]);
    });

    it("sends the token to the GitHub API host only", () =>
    {
        expect(urlApi("/repos/compte/donnees/contents/data/a.json")).toBe(
            "https://api.github.com/repos/compte/donnees/contents/data/a.json");
        // A path typed as a full address would carry the token elsewhere
        expect(() => { return urlApi("https://exemple.org/vol"); }).toThrow(/Adresse refusée/);
        expect(() => { return urlApi("//exemple.org/vol"); }).toThrow(/Adresse refusée/);
    });

    it("drops the byte order mark a spreadsheet export puts ahead of the header", () =>
    {
        const bom = String.fromCharCode(0xfeff);
        const csv = bom + "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie\n"
                  + "2026-11-24,70.7,24.0,55.0,40.0,4.0,,,sure\n";
        const r = completerCsv(csv, [{ date: "2026-11-25", poids: 98.5, maj: 1 }]);
        expect(r.csv.startsWith("date,")).toBe(true);
        expect(lireCsv(bom + "2026-11-24,70.7,,,,,,,sure\n")).toHaveLength(1);
    });

    it("merges two devices without losing entries and honours deletions", () =>
    {
        let a = etatVide("2026-11-20");
        let b = { ...a };
        a = noter(a, { type: "pesee", date: "2026-11-25" });
        b = noter(b, { type: "yeux", date: "2026-11-25" });
        b = noter(b, { type: "dehors", date: "2026-11-25", minutes: 30 });
        const mort = b.entrees[1].id;
        b = { ...b, entrees: b.entrees.filter((x) => { return x.id !== mort; }), supprimes: [mort] };
        const f = fusionner(a, { ...b, entrees: [...b.entrees] });
        expect(champ(f.entrees, "type").sort()).toEqual(["pesee", "yeux"]);
        // The tombstone wins even over a copy that still hold the deleted line
        const g = fusionner({ ...a, entrees: [...a.entrees, ...b.entrees, { ...b.entrees[0], id: mort }] }, b);
        expect(champ(g.entrees, "id")).not.toContain(mort);
    });
});

describe("reading a state back", () =>
{
    it("refuses what is not a Saga state and fills what an older version did not write", () =>
    {
        const refus = /pas une sauvegarde Saga/;
        expect(() => { return etatDepuis('{"version": 0, "entrees": []}', "2026-11-30"); }).toThrow(refus);
        expect(() => { return etatDepuis("[1, 2]", "2026-11-30"); }).toThrow(refus);
        const ancien = { version: 1, creeLe: "2026-10-01", entrees: [{ id: "a", type: "yeux", date: "2026-10-02" }] };
        const e = etatDepuis(JSON.stringify(ancien), "2026-11-30");   
        expect(e.creeLe).toBe("2026-10-01");
        expect(e.entrees).toHaveLength(1);
        expect(e.quetes).toEqual([]);
        expect(e.budget.revisions).toEqual([]);
    });
});


describe("merge of edited records", () =>
{
    it("keeps the newest copy of a project, so an unticked step stays unticked", () =>
    {
        const a = etatVide("2026-11-30");
        const coche = { id: "p", titre: "Article", domaine: "forge" as const, etapes: [{ id: "s", titre: "Intro",
            faite: "2026-12-01" }], maj: 1 };
        const decoche = { ...coche, titre: "Article corrigé", etapes: [{ id: "s", titre: "Intro" }], maj: 2 };
        const m = fusionner({ ...a, projets: [coche] }, { ...a, projets: [decoche] });
        expect(m.projets[0].titre).toBe("Article corrigé");
        // Exact equality : a step still carrying faite would fails here
        expect(m.projets[0].etapes).toEqual([{ id: "s", titre: "Intro" }]);
    });

    it("merges custom treats and their deletions", () =>
    {
        const a = etatVide("2026-11-30");
        const m = fusionner({ ...a, plaisirs: [{ id: "x", libelle: "Burger", cout: 2 }] },
                            { ...a, plaisirs: [{ id: "y", libelle: "Crêpe", cout: 1 }], supprimes: ["x"] });
        expect(champ(m.plaisirs, "libelle")).toEqual(["Crêpe"]);
    });
});


describe("sync round trip", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });

    it("refuses to send anything to a public repository", async () =>
    {
        const g = fauxGithub(false, {});
        const e = { ...etatSynchro(), pesees: [{ date: "2026-11-25", poids: 98, maj: 1 }] };
        await expect(synchroniser(e)).rejects.toThrow(/est public/);
        expect(g.ecritures).toHaveLength(0);
    });

    it("rewrites the csv line of a weigh-in corrected after its export", async () =>
    {
        const csv0 = `${ENTETE}\n2026-11-25,99.0,,,,,98.5,98.0,appli\n`;
        const g = fauxGithub(true, { "data/journal_quotidien.csv": { texte: csv0, sha: "c1" } });
        const e = { ...etatSynchro(), pesees: [{ date: "2026-11-25", poids: 98, maj: 2 }] };
        await synchroniser(e);
        const csv = g.ecritures.find((x) => { return x.chemin === "data/journal_quotidien.csv"; })!.texte;
        // The objective columns of the line survive the correction
        expect(csv.split("\n")[1]).toBe("2026-11-25,98.0,,,,,98.5,98.0,appli");
    });

    it("takes a deleted weigh-in out of the csv, never a handwritten line", async () =>
    {
        const csv0 = `${ENTETE}\n2026-11-24,70.7,,,,,,,sure\n2026-11-25,70.4,,,,,,,appli\n`;
        const g = fauxGithub(true, { "data/journal_quotidien.csv": { texte: csv0, sha: "c1" } });
        const e = { ...etatSynchro(), peseesRetirees: [{ date: "2026-11-24", maj: 5 }, { date: "2026-11-25", maj: 5 }] };
        const r = await synchroniser(e);
        const csv = g.ecritures.find((x) => { return x.chemin === "data/journal_quotidien.csv"; })!.texte;
        expect(csv).toContain("2026-11-24,70.7");
        expect(csv).not.toContain("2026-11-25");
        expect(r.etat.peseesRetirees!.every((x) => { return x.horsCsv; })).toBe(true);
    });

    it("never pushes the token, under any field name", async () =>
    {
        const g = fauxGithub(true, { "data/journal_quotidien.csv": { texte: `${ENTETE}\n`, sha: "c1" } });
        await synchroniser({ ...etatSynchro(), pesees: [{ date: "2026-11-25", poids: 98, maj: 1 }] });
        expect(g.ecritures.length).toBeGreaterThan(1);
        for (const w of g.ecritures)
        {
            expect(w.texte).not.toContain(JETON);
        }
    });

    it("never leaves the checked repository through a path", async () =>
    {
        const g = fauxGithub(true, {});
        const e = { ...etatSynchro(), sync: { ...etatSynchro().sync!,
            cheminEtat: "../../../../repos/compte/public/contents/fuite.json" } };
        await expect(synchroniser(e)).rejects.toThrow(/Chemin refusé/);
        expect(g.ecritures).toHaveLength(0);
        expect(() => { return urlDepot({ ...e.sync!, depot: "compte/../autre" }); }).toThrow(/Dépôt invalide/);
        // A sibling repository whose name starts like the checked one
        expect(() => { return urlDepot(e.sync!, "../../donnees-public/contents/x.json"); }).toThrow(/Chemin refusé/);
    });

    it("keeps the handwritten mark of a corrected line, which stays protected", async () =>
    {
        const csv0 = `${ENTETE}\n2026-11-24,70.7,,,,,,,sure\n`;
        const g = fauxGithub(true, { "data/journal_quotidien.csv": { texte: csv0, sha: "c1" } });
        const r = await synchroniser({ ...etatSynchro(), pesees: [{ date: "2026-11-24", poids: 98.2, maj: 2 }] });
        const ecrit = () => { return g.ecritures.filter((x) => { return x.chemin.endsWith(".csv"); }).at(-1)!.texte; };
        expect(ecrit()).toContain("2026-11-24,98.2,,,,,,,sure");
        await synchroniser({ ...r.etat, pesees: [], peseesRetirees: [{ date: "2026-11-24", maj: 9 }] });
        expect(ecrit()).toContain("2026-11-24,98.2");
    });
});


describe("csv completion", () =>
{
    it("leaves a line alone when only its writing differs", () =>
    {
        const csv = `${ENTETE}\n2026-11-25,70.70,24,,,,,,sure\n`;
        const r = completerCsv(csv, [{ date: "2026-11-25", poids: 70.7, fat: 24, maj: 1 }]);
        expect(r.corrigees).toEqual([]);
        expect(r.csv).toContain("2026-11-25,70.70,24,,,,,,sure");
    });
});


describe("reading a damaged state", () =>
{
    it("turns non finite numbers into zero and drops lines without a day", () =>
    {
        const json = '{"version": 1, "creeLe": "2026-11-01", "entrees": ['
                   + '{"id": "a", "type": "yeux", "date": "2026-11-02", "xp": 1e400, "or": -3},'
                   + '{"id": "b", "type": "yeux"}], "reglages": {"xpParCentime": 0, "ecranBase": 30}}';
        const e = etatDepuis(json, "2026-11-30");
        expect(e.entrees).toHaveLength(1);
        expect(e.entrees[0]).toMatchObject({ xp: 0, or: 0, heure: "00:00" });
        expect(e.reglages).toEqual({ ecranBase: 30 });
    });

    it("says when a backup comes from a newer version", () =>
    {
        expect(() => { return etatDepuis('{"version": 2, "entrees": []}', "2026-11-30"); }).toThrow(/plus récente/);
    });

    it("computes a level without looping on a huge total", () =>
    {
        // Regression test for 1.1e34 hanging the rounding nudge loop at float precision limits
        for (const enorme of [1.1e34, 1e300, 9.7e20, 3.3e17])
        {
            expect(niveau(enorme).niveau).toBeGreaterThan(1);
        }
        expect(niveau(Number.POSITIVE_INFINITY).niveau).toBe(1);
        const xp = etatDepuis(JSON.stringify({ version: 1, entrees: [{ id: "a", type: "yeux", date: "2026-11-02",
            xp: 1.1e34 }] }), "2026-11-30").entrees[0].xp;
        expect(xp).toBeLessThanOrEqual(1000);
        for (let xp = 0; xp < 3000; xp += 7)
        {
            const n = niveau(xp).niveau;
            expect(50 * n * (n - 1) <= xp && xp < 50 * (n + 1) * n).toBe(true);
        }
    });
});


describe("merge between devices", () =>
{
    const base = etatVide("2026-11-20");

    it("keeps the newest copy of a disruption, so a closed trip stays closed", () =>
    {
        const ouvert = { id: "v", mode: "voyage" as const, debut: "2026-11-20", fin: "2026-12-10", planifie: false,
                        maj: 1 };
        const clos = { ...ouvert, fin: "2026-11-24", maj: 2 };
        expect(fusionner({ ...base, modes: [ouvert] }, { ...base, modes: [clos] }).modes[0].fin).toBe("2026-11-24");
    });

    it("joins the challenges both devices picked and honours a removal", () =>
    {
        const a = { ...base, sagas: [{ numero: 1, defis: [{ id: "x", titre: "A" }, { id: "y", titre: "B" }] }] };
        const b = { ...base, sagas: [{ numero: 1, defis: [{ id: "x", titre: "A" }, { id: "z", titre: "C" }] }],
                    supprimes: ["y"] };
        expect(champ(fusionner(a, b).sagas[0].defis, "id")).toEqual(["x", "z"]);
    });

    it("keeps one bonus per key whichever device granted it", () =>
    {
        const ligne = (id: string): Entree =>
        {
            return { id, type: "bonus", cle: "prepa:m", raison: "r", date: "2026-11-22", heure: "08:00", xp: 15, or: 7,
                     gainEcran: 0, domaine: "esprit" };
        };
        const f = fusionner({ ...base, entrees: [ligne("b2")] }, { ...base, entrees: [ligne("a1")] });
        expect(champ(f.entrees, "id")).toEqual(["a1"]);
        expect(champ(fusionner({ ...base, entrees: [ligne("a1")] }, { ...base, entrees: [ligne("b2")] }).entrees,
                     "id")).toEqual(["a1"]);
    });

    it("holds the daily sport cap over sessions recorded on two devices", () =>
    {
        const j = "2026-11-25";
        const a = noter(base, { type: "sport", date: j, activite: "salle", minutes: 80, difficulte: "intense",
                               heure: "08:00" });
        const b = noter(base, { type: "sport", date: j, activite: "natation", minutes: 80, difficulte: "intense",
                                heure: "18:00" });
        const f = fusionner(a, b);
        let xp = 0;
        for (const e of f.entrees)
        {
            xp += e.xp;
        }
        expect(xp).toBe(120);
        expect(champ(f.entrees, "xp")).toEqual([120, 0]);
    });

    it("keeps a manual budget change instead of rolling back to the last review", () =>
    {
        const e = { ...base, budget: { plancher: 5, plafond: 8, maj: 9,
            revisions: [{ date: "2026-11-21", plancher: 3, plafond: 6, raison: "r" }] } };
        expect(fusionner(e, e).budget).toMatchObject({ plancher: 5, plafond: 8 });
        const vieux = { ...e, budget: { ...e.budget, plancher: 3, plafond: 6, maj: 1 } };
        expect(fusionner(vieux, e).budget).toMatchObject({ plancher: 5, plafond: 8 });
    });

    it("keeps the newest settings", () =>
    {
        const a = { ...base, reglages: { ecranBase: 10 }, reglagesMaj: 1 };
        const b = { ...base, reglages: { ecranBase: 30 }, reglagesMaj: 2 };
        expect(fusionner(a, b).reglages).toEqual({ ecranBase: 30 });
    });

    it("lets a deleted weigh-in stay deleted, and a newer one come back", () =>
    {
        const p = { date: "2026-11-25", poids: 98, maj: 1 };
        const a = { ...base, pesees: [p] };
        const b = { ...base, peseesRetirees: [{ date: "2026-11-25", maj: 2 }] };
        expect(fusionner(a, b).pesees).toEqual([]);
        expect(fusionner({ ...base, pesees: [{ ...p, maj: 3 }] }, b).pesees).toHaveLength(1);
    });
});


describe("csv destinations, frozen gold and comeback quests", () =>
{
    const base = etatVide("2026-11-20");
    afterEach(() => { vi.unstubAllGlobals(); });

    it("sends the remote history to a new csv, read from the remote state", async () =>
    {
        // The remote state holds a weigh-in already sent to the old journal
        const vieux = { ...etatSynchro().sync!, cheminCsv: "data/vieux.csv" };
        const distant = { ...base, pesees: [{ date: "2026-11-24", poids: 98, maj: 5,
                                             exporteeVers: destination(vieux) }] };
        const g = fauxGithub(true, { "data/saga_etat.json": { texte: JSON.stringify(distant), sha: "e1" } });
        const neuf = nouvelleDestination(etatVide("2026-11-20"), { ...vieux, cheminCsv: "data/nouveau.csv" });
        await synchroniser(neuf);
        const csv = g.ecritures.find((x) => { return x.chemin === "data/nouveau.csv"; });
        expect(csv?.texte).toContain("2026-11-24,98.0");
    });

    it("never makes an old value look edited when only the destination changes", () =>
    {
        const ici = { ...etatSynchro(), pesees: [{ date: "2026-11-24", poids: 98, maj: 5 }] };
        const ailleurs = { ...base, pesees: [{ date: "2026-11-24", poids: 97, maj: 7 }] };
        const change = nouvelleDestination(ici, { ...ici.sync!, cheminCsv: "data/autre.csv" });
        expect(fusionner(change, ailleurs).pesees[0].poids).toBe(97);
    });

    it("sends again a weigh-in whose 2 copies disagree, so the csv ends on the merged value", () =>
    {
        const d = destination(etatSynchro().sync!);
        const a = { ...base, pesees: [{ date: "2026-11-24", poids: 98, maj: 5 }] };
        const b = { ...base, pesees: [{ date: "2026-11-24", poids: 97, maj: 7, exporteeVers: d }] };
        expect(fusionner(a, b).pesees[0]).toMatchObject({ poids: 97 });
        expect(fusionner(a, b).pesees[0].exporteeVers).toBeUndefined();
        const memes = { ...base, pesees: [{ date: "2026-11-24", poids: 97, maj: 5 }] };
        expect(fusionner(memes, b).pesees[0].exporteeVers).toBe(d);
    });

    it("refuses a csv path equal to the state file", async () =>
    {
        const g = fauxGithub(true, {});
        const e = { ...etatSynchro(), sync: { ...etatSynchro().sync!, cheminCsv: "data/saga_etat.json" } };
        await expect(synchroniser(e)).rejects.toThrow(/même fichier/);
        expect(g.appel).not.toHaveBeenCalled();
    });

    it("never rewrites past gold with today's rate when no point moves", () =>
    {
        const j = "2026-11-25";
        let e: Etat = noter(base, { type: "sport", date: j, activite: "salle", minutes: 60, difficulte: "moderee" });
        const or = e.entrees[0].or;
        e = { ...e, reglages: { xpParCentime: 10 } };
        expect(rebaremer(e, j).entrees[0].or).toBe(or);
    });

    it("reads one weigh-in per day from the notebook, and no impossible day", () =>
    {
        const csv = "2026-11-24,98,,,,,,,sure\n2026-11-24,102,,,,,,,sure\n2026-11-24,106,,,,,,,sure\n"
                  + "2026-02-31,97,,,,,,,sure\n";
        expect(lireCsv(csv).map((x) => { return [x.date, x.poids]; })).toEqual([["2026-11-24", 106]]);
    });

    it("bounds the treat budget and the modes read back", () =>
    {
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [], budget: { plancher: 1e300, plafond: 1e300 },
            modes: [{ id: "m", mode: "toString", debut: "2026-11-01", fin: "2026-11-02" }] }), "2026-11-30");
        expect(e.budget.plafond).toBeLessThanOrEqual(20);
        expect(e.modes).toEqual([]);
    });

    it("keeps one comeback quest per day, and one reward", () =>
    {
        const q = (id: string) => { return { id, debut: "2026-11-23", fin: "2026-11-24", raison: "r" }; };
        const b = (id: string): Entree =>
        {
            return { id: "b" + id, type: "bonus", cle: `quete:${id}`, raison: "r", date: "2026-11-24", heure: "09:00",
                     xp: 50, or: 0, gainEcran: 0, domaine: "esprit" };
        };
        const f = fusionner({ ...base, quetes: [q("y")], entrees: [b("y")] },
                            { ...base, quetes: [q("x")], entrees: [b("x")] });
        const g = fusionner({ ...base, quetes: [q("x")], entrees: [b("x")] },
                            { ...base, quetes: [q("y")], entrees: [b("y")] });
        for (const m of [f, g])
        {
            expect(champ(m.quetes, "id")).toEqual(["x"]);
            expect(bonus(m, "quete:")).toEqual(["quete:x"]);
        }
    });

    it("rewards a comeback on a task only once both days reach the threshold", () =>
    {
        let e = etatVide("2026-11-20");
        e = noter(e, { type: "tache", date: "2026-11-23", quoi: "menage", minutes: 5 });
        e = noter(e, { type: "tache", date: "2026-11-25", quoi: "menage", minutes: 5 });
        expect(bonus(e, "rattrapage:")).toEqual([]);
        let f = etatVide("2026-11-20");
        f = noter(f, { type: "tache", date: "2026-11-23", quoi: "menage", minutes: 10 });
        f = noter(f, { type: "tache", date: "2026-11-25", quoi: "menage", minutes: 5 });
        expect(bonus(f, "rattrapage:")).toEqual([]);
        f = noter(f, { type: "tache", date: "2026-11-25", quoi: "menage", minutes: 5 });
        expect(bonus(f, "rattrapage:")).toHaveLength(1);
    });
});


describe("profiles sharing one private repository", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });

    it("gives each profile its own state file and journal", () =>
    {
        expect(cheminsDuProfil("alice")).toEqual({ cheminEtat: "data/saga/alice.json",
                                                   cheminCsv: "data/saga/alice.csv" });
        expect(profilValide("alice")).toBe(true);
        expect(profilValide("../bob")).toBe(false);
        expect(profilValide("Alice")).toBe(false);
    });

    it("never pours a state with entries into another profile", () =>
    {
        const s = { ...etatSynchro().sync!, profil: "alice" };
        const e = noter(nouvelleDestination(etatVide("2026-11-20"), s), { type: "yeux", date: "2026-11-21" });
        expect(e.profil).toBe("alice");
        expect(() => { return nouvelleDestination(e, { ...s, profil: "bob" }); }).toThrow(/déjà le profil alice/);
        // A state still empty may still pick another profile
        expect(nouvelleDestination(etatVide("2026-11-20"), { ...s, profil: "bob" }).profil).toBe("bob");
    });

    it("never syncs without a profile, 2 empty ones would share a file", async () =>
    {
        const g = fauxGithub(true, {});
        const sans = { ...etatSynchro(), sync: { ...etatSynchro().sync!, profil: undefined } };
        await expect(synchroniser(sans)).rejects.toThrow(/Aucun profil/);
        expect(g.appel).not.toHaveBeenCalled();
    });

    it("refuses to merge the remote state of another profile", async () =>
    {
        const autre = { ...etatVide("2026-11-20"), profil: "bob" };
        const g = fauxGithub(true, { "data/saga/alice.json": { texte: JSON.stringify(autre), sha: "e1" } });
        const s = { ...etatSynchro().sync!, profil: "alice", ...cheminsDuProfil("alice") };
        await expect(synchroniser(nouvelleDestination(etatVide("2026-11-20"), s))).rejects.toThrow(/profil bob/);
        expect(g.ecritures).toHaveLength(0);
    });

    it("keeps the profile through a reload and pushes it with the state", async () =>
    {
        const s = { ...etatSynchro().sync!, profil: "alice", ...cheminsDuProfil("alice") };
        const e = nouvelleDestination(etatVide("2026-11-20"), s);
        expect(etatDepuis(JSON.stringify(e), "2026-11-30").profil).toBe("alice");
        const g = fauxGithub(true, {});
        await synchroniser(e);
        const pousse = JSON.parse(g.ecritures.find((x) => { return x.chemin === "data/saga/alice.json"; })!.texte);
        expect(pousse.profil).toBe("alice");
    });
});


describe("csv columns, line ends and weight milestones", () =>
{
    it("keeps the columns added by hand and the quoted cells of a corrected line", () =>
    {
        const csv = `${ENTETE},note\n2026-11-24,99.0,,,,,98.5,98.0,sure,"lundi, après le sport"\n`;
        const r = completerCsv(csv, [{ date: "2026-11-24", poids: 98, maj: 2 }]);
        expect(r.csv.split("\n")[1]).toBe('2026-11-24,98.0,,,,,98.5,98.0,sure,"lundi, après le sport"');
    });

    it("finds the source column after a quoted decimal comma", () =>
    {
        // French spreadsheet decimal "98,5" - naive comma splitting would shift the source column
        const csv = `${ENTETE}\n2026-11-25,70.4,,,,,"98,0",,appli\n2026-11-26,98.1,,,,,"97,5",,sure\n`;
        const r = completerCsv(csv, [], ["2026-11-25", "2026-11-26"]);
        expect(r.retirees).toEqual(["2026-11-25"]);
        expect(r.csv).toContain('2026-11-26,98.1,,,,,"97,5",,sure');
    });

    it("keeps the line ends of a csv saved by a spreadsheet", () =>
    {
        const csv = `${ENTETE}\r\n2026-11-24,70.7,,,,,,,sure\r\n`;
        const r = completerCsv(csv, [{ date: "2026-11-25", poids: 70.4, maj: 1 }]);
        expect(r.csv).toBe(`${ENTETE}\r\n2026-11-24,70.7,,,,,,,sure\r\n2026-11-25,70.4,,,,,,,appli\r\n`);
    });

    it("reads the local sync settings field by field", () =>
    {
        const json = JSON.stringify({ version: 1, entrees: [], sync: { jeton: "j", depot: "a/b", branche: 7,
            cheminEtat: ["x"], auto: "oui", profil: "../x", derniere: "hier" } });
        expect(etatDepuis(json, "2026-11-30", true).sync).toEqual({ jeton: "j", depot: "a/b", branche: "main",
                                                                     cheminEtat: "", cheminCsv: "" });
    });

    it("celebrates every 5 kg crossed from any starting weight", () =>
    {
        let e = etatVide("2026-11-01");
        e = { ...e, pesees: pesees("2026-11-01", 30, 88.6, -0.2) };
        const paliers = bonus(regler(e, "2026-11-30").etat, "palier:");
        expect(paliers).toEqual(["palier:85"]);
    });
});


describe("what belongs to a profile and what a proof holds", () =>
{
    it("refuses to switch profile while weigh-ins imported alone are still here", () =>
    {
        const s = { ...etatSynchro().sync! };
        const alice = { ...nouvelleDestination(etatVide("2026-11-20"), s),
                        pesees: [{ date: "2026-11-21", poids: 70.7, maj: 1 }] };
        expect(alice.entrees).toEqual([]);
        expect(() => { return nouvelleDestination(alice, { ...s, profil: "bob" }); }).toThrow(/déjà le profil alice/);
    });

    it("never lets a 3rd device bring back a weigh-in typed again then deleted", () =>
    {
        const j = "2026-11-25";
        const base = { ...etatVide("2026-11-20"), pesees: [{ date: j, poids: 70.9, maj: 1 }] };
        // B deletes it, types it again, deletes that one too. A deletes its old copy later, C kept the 2nd
        const b = retirerPesee({ ...retirerPesee(base, j, 2), pesees: [{ date: j, poids: 70.4, maj: 3 }] }, j, 4);
        const a = retirerPesee(base, j, 5);
        const c = { ...base, pesees: [{ date: j, poids: 70.4, maj: 3 }] };
        expect(fusionner(fusionner(a, b), c).pesees).toEqual([]);
        expect(fusionner(c, fusionner(b, a)).pesees).toEqual([]);
    });

    it("takes back a checked challenge once its proof is deleted", () =>
    {
        const j = "2026-11-25";
        let e: Etat = { ...etatVide("2026-11-23"), sagas: [{ numero: 1, defis: [
            { id: "rando", titre: "Une randonnée de 3 h ou plus", auto: "rando-3h" }] }] };
        e = noter(e, { type: "sport", date: j, activite: "randonnee", minutes: 200, difficulte: "moderee" });
        e = regler(e, j).etat;
        const defi = deType(e, "defi");
        expect(defi).toHaveLength(1);
        const rando = deType(e, "sport")[0];
        e = regler({ ...e, entrees: e.entrees.filter((x) => { return x.id !== rando.id; }) }, j).etat;
        expect(deType(e, "defi")).toEqual([]);
        expect(e.supprimes).toContain(defi[0].id);
    });

    it("never pays a milestone for weigh-ins dated after the settled day", () =>
    {
        const e = { ...etatVide("2026-11-01"), pesees: [...pesees("2026-11-01", 20, 80, 0),
                                                         ...pesees("2027-11-01", 10, 100, 0)] };
        expect(bonus(regler(e, "2026-11-20").etat, "palier:")).toEqual([]);
    });
});


describe("a deleted weigh-in across devices", () =>
{
    it("never lets a late deletion take a weigh-in typed again elsewhere", () =>
    {
        const j = "2026-11-25";
        const base = { ...etatVide("2026-11-20"), pesees: [{ date: j, poids: 70.9, maj: 1 }] };
        // Device B deletes it then types it again, device A, not synced, deletes the old copy later
        const b = { ...retirerPesee(base, j, 2), pesees: [{ date: j, poids: 70.4, maj: 3 }] };
        const a = retirerPesee(base, j, 4);
        for (const f of [fusionner(a, b), fusionner(b, a)])
        {
            expect(champ(f.pesees, "poids")).toEqual([70.4]);
        }
        // Against the copy it deleted, the tombstone still holds, an old one without visee too
        expect(fusionner(a, base).pesees).toEqual([]);
        expect(fusionner({ ...base, peseesRetirees: [{ date: j, maj: 4 }] }, b).pesees).toEqual([]);
    });
});


describe("where a token may be kept", () =>
{
    it("refuses a token on a github.io page, any other host keeps it", () =>
    {
        const s = { ...etatSynchro().sync! };
        for (const h of ["pohurier.github.io", "github.io"])
        {
            expect(() => { return nouvelleDestination(etatVide("2026-11-20"), s, h); }).toThrow(/Jeton refusé/);
        }
        expect(nouvelleDestination(etatVide("2026-11-20"), s, "saga.pohu.dev").sync!.jeton).toBe(JETON);
        expect(nouvelleDestination(etatVide("2026-11-20"), s, "evilgithub.io").sync!.jeton).toBe(JETON);
    });

    it("refuses sync settings with an empty repository, branch or state file", () =>
    {
        const s = { ...etatSynchro().sync! };
        const vides = [["depot", /Dépôt requis/], ["branche", /Branche requise/],
                       ["cheminEtat", /Fichier d'état requis/]] as const;
        for (const [cle, motif] of vides)
        {
            expect(() => { return nouvelleDestination(etatVide("2026-11-20"), { ...s, [cle]: " " }); }).toThrow(motif);
        }
    });
});


describe("merge that converges", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });

    const j = "2026-11-25";

    // 2 devices diverging on every tie the merge has : same edit time, same settings stamp
    // same day of revision, an achievement dated apart and deletions crossing
    function divergents(base: Etat): [Etat, Etat]
    {
        const a: Etat = { ...noter(base, { type: "pomodoro", date: j, heure: "09:00" }),
            pesees: [{ poids: 70.4, date: j, maj: 7 }],
            budget: { ...base.budget, revisions: [{ date: j, plancher: 2, plafond: 4, raison: "a" }] },
            reglages: { ecranBase: 30 }, reglagesMaj: 3,
            succes: [{ id: "premiere", date: j }],
            supprimes: ["x2", "x1"] };
        const b: Etat = { ...noter(base, { type: "pomodoro", date: j, heure: "10:00" }),
            pesees: [{ date: j, maj: 7, poids: 70.9 }],
            budget: { ...base.budget, revisions: [{ date: j, plancher: 3, plafond: 5, raison: "b" }] },
            reglages: { ecranBase: 45 }, reglagesMaj: 3,
            succes: [{ id: "premiere", date: "2026-11-24" }],
            supprimes: ["x3"] };
        return [a, b];
    }

    it("writes the same file from either side, ties included", () =>
    {
        const [a, b] = divergents(etatVide("2026-11-20"));
        expect(JSON.stringify(fusionner(a, b))).toBe(JSON.stringify(fusionner(b, a)));
        expect(fusionner(a, b).supprimes).toEqual(["x1", "x2", "x3"]);
    });

    it("picks a tied copy by its values, never by the order of its keys", () =>
    {
        const [a, b] = divergents(etatVide("2026-11-20"));
        const autreOrdre = { ...b, pesees: [{ poids: 70.9, date: j, maj: 7 }] };
        const memeOrdre = { ...a, pesees: [{ date: j, maj: 7, poids: 70.4 }] };
        for (const [x, y] of [[a, b], [b, a], [a, autreOrdre], [memeOrdre, b], [autreOrdre, memeOrdre]])
        {
            expect(fusionner(x, y).pesees[0].poids).toBe(70.4);
        }
    });

    it("reads back a state it wrote without a byte changed", () =>
    {
        const [a, b] = divergents(etatVide("2026-11-20"));
        const une = JSON.stringify(etatDepuis(JSON.stringify(fusionner(a, b)), "2026-11-30"));
        expect(JSON.stringify(etatDepuis(une, "2026-11-30"))).toBe(une);
    });

    it("stops writing once 2 devices took each other's lines", async () =>
    {
        const g = fauxGithub(true, { "data/journal_quotidien.csv": { texte: `${ENTETE}\n`, sha: "c1" } });
        let [a, b] = divergents(etatSynchro());
        a = (await synchroniser(a)).etat;
        b = (await synchroniser(b)).etat;
        a = (await synchroniser(a)).etat;
        const avant = g.ecritures.length;
        for (let i = 0; i < 2; i++)
        {
            b = (await synchroniser(b)).etat;
            a = (await synchroniser(a)).etat;
        }
        expect(g.ecritures.slice(avant)).toEqual([]);
        expect(JSON.stringify({ ...a, sync: undefined })).toBe(JSON.stringify({ ...b, sync: undefined }));
        // Weigh-in entered between 2 syncs - its device pushes it and the peer has nothing to add
        a = (await synchroniser({ ...a, pesees: [...a.pesees, { poids: 70.2, maj: 9, date: "2026-11-26" }] })).etat;
        const apres = g.ecritures.length;
        b = (await synchroniser(b)).etat;
        expect(g.ecritures.slice(apres)).toEqual([]);
    });
});
