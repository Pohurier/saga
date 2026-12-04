import { afterEach, describe, expect, it, vi } from "vitest";
import type { Entree, Etat, Pesee } from "../src/core/types";
import { estHeure, estJour, etatDepuis, etatVide, modeDu, reglages, reglageValide } from "../src/core/etat";
import { fusionner, importerSauvegarde, retirerPesee } from "../src/core/fusion";
import { supprimable } from "../src/core/defis";
import { enregistrer, finaliser, rebaremer, type Brouillon } from "../src/core/regles";
import { budget, ecrans, niveau, rang, series, aNePasRater, sagaDu, semaineCible } from "../src/core/bilan";
import { regler, propositionRevision, repondreRevision } from "../src/core/reglement";
import { pente, zone, moyenne7 } from "../src/core/tendance";
import { cheminsDuProfil, completerCsv, destination, importerHistorique, lireCsv, nouvelleDestination, profilValide,
        synchroniser } from "../src/core/sync";
import { urlApi, urlDepot } from "../src/core/github";
import { ajouterJours, dureeEnSemaines, lundi } from "../src/core/dates";
import { SUCCES, titreSucces } from "../src/core/succes";


// A draw above 1/12 never triggers a surprise
const jamais = () => { return 0.99; };

function noter(e: Etat, b: Brouillon): Etat
{
    return { ...e, entrees: [...e.entrees, ...enregistrer(e, b, jamais).entrees] };
}


function pesees(debut: string, n: number, depart: number, parJour: number): Pesee[]
{
    const r: Pesee[] = [];
    for (let i = 0; i < n; i++)
    {
        r.push({ date: ajouterJours(debut, i), poids: depart + parJour * i, maj: 0 });
    }
    return r;
}


// Keys of the bonuses whose key starts with the prefix, in journal order
function bonus(e: Etat, prefixe: string): string[]
{
    const cles: string[] = [];
    for (const x of e.entrees)
    {
        if (x.type === "bonus" && x.cle.startsWith(prefixe))
        {
            cles.push(x.cle);
        }
    }
    return cles; 
}


function deType(e: Etat, type: Entree["type"]): Entree[]
{
    return e.entrees.filter((x) => { return x.type === type; });
}


function champ<T, K extends keyof T>(liste: T[] | undefined, k: K): T[K][]
{
    return (liste ?? []).map((x) => { return x[k]; });
}

describe("dates", () =>
{
    it("finds the monday of a week", () =>
    {
        expect(lundi("2026-11-25")).toBe("2026-11-23");
        expect(lundi("2026-11-29")).toBe("2026-11-23");
        expect(lundi("2026-11-30")).toBe("2026-11-30");
    });
});

describe("trend", () =>
{
    it("measures a steady loss in kg per week", () =>
    {
        const p = pesees("2026-11-01", 14, 100, -0.1);
        expect(pente(p, "2026-11-14", 14)).toBeCloseTo(-0.7, 5);
        expect(zone(-0.7)).toBe("bande");
    });

    it("ignores a single water-retention spike", () =>
    {
        const p = pesees("2026-11-01", 14, 100, -0.1);
        p[7] = { ...p[7], poids: p[7].poids + 2 };
        expect(pente(p, "2026-11-14", 14)).toBeCloseTo(-0.7, 1);
    });

    it("needs enough weigh-ins", () =>
    {
        expect(pente(pesees("2026-11-01", 3, 100, 0), "2026-11-03", 14)).toBeNull();
        expect(moyenne7(pesees("2026-11-01", 2, 100, 0), "2026-11-02")).toBeNull();
    });

    it("never rewards a loss that is too fast", () =>
    {
        expect(zone(-1.5)).toBe("rapide");
    });
});

describe("scoring", () =>
{
    const j = "2026-11-25";

    it("validates a chore at 10 minutes and completes it at 30", () =>
    {
        let e = etatVide(j);
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 5 });
        expect(e.entrees[0].xp).toBe(0);
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 5 });
        expect(e.entrees[1].xp).toBe(10);
        expect(e.entrees[1].gainEcran).toBe(10);
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 20 });
        expect(e.entrees[2].xp).toBe(15);   
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 30 });
        expect(e.entrees[3].xp).toBe(0);
    });

    it("gives diminishing pomodoro points so long days are not rewarded", () =>
    {
        let e = etatVide(j);
        for (let i = 0; i < 14; i++)
        {
            e = noter(e, { type: "pomodoro", date: j });
        }
        const xp = champ(e.entrees, "xp");
        expect(xp.slice(0, 8)).toEqual(Array(8).fill(8));
        expect(xp.slice(8, 12)).toEqual(Array(4).fill(3));
        expect(xp.slice(12)).toEqual([0, 0]);
    });

    it("caps sport points per day and scales them by difficulty", () =>
    {
        let e = etatVide(j);
        e = noter(e, { type: "sport", date: j, activite: "salle", minutes: 60, difficulte: "intense" });
        expect(e.entrees[0].xp).toBe(90);
        e = noter(e, { type: "sport", date: j, activite: "marche", minutes: 120, difficulte: "faible" });
        expect(e.entrees[1].xp).toBe(30);
    });

    it("rewards coming back the day after a miss", () =>
    {
        let e = etatVide("2026-11-20");
        e = noter(e, { type: "pesee", date: "2026-11-23" });
        e = noter(e, { type: "pesee", date: "2026-11-25" });
        expect(bonus(e, "rattrapage:pesee")).toHaveLength(1);  
    });


    it("does not count a missed day spent in a disruption mode", () =>
    {
        let e = etatVide("2026-11-20");
        e = { ...e, modes: [{ id: "m", mode: "voyage", debut: "2026-11-24", fin: "2026-11-24", planifie: false }] };
        e = noter(e, { type: "pesee", date: "2026-11-23" });
        e = noter(e, { type: "pesee", date: "2026-11-25" });
        expect(deType(e, "bonus")).toHaveLength(0);
        expect(modeDu(e, "2026-11-24")).toBe("voyage");
    });

    it("keeps gold under the monthly ceiling", () =>
    {
        let e = etatVide(j);
        e = { ...e, reglages: { plafondOrMois: 50 } };
        for (let i = 0; i < 5; i++)
        {
            e = noter(e, { type: "sport", date: j, activite: "salle", minutes: 60, difficulte: "moderee" });
        }
        let or = 0;
        for (const x of e.entrees)
        {
            or += x.or;
        }
        expect(or).toBe(50);
    });

    it("grants a rare surprise at most once a day", () =>
    {
        let e = etatVide(j);
        const toujours = () => { return 0; };
        for (let i = 0; i < 3; i++)
        {
            e = { ...e, entrees: [...e.entrees, ...enregistrer(e, { type: "yeux", date: j }, toujours).entrees] };
        }
        expect(deType(e, "bonus")).toHaveLength(1);
    });
});


describe("treat budget and screens", () =>
{
    const j = "2026-11-25";


    it("starts at the floor and grows with the week's XP up to the ceiling", () =>
    {
        let e = etatVide(j);
        expect(budget(e, j).total).toBe(3);
        for (let i = 0; i < 3; i++)
        {
            e = noter(e, { type: "sport", date: ajouterJours("2026-11-23", i), activite: "salle", minutes: 80,
                          difficulte: "intense" });
        }
        expect(budget(e, j).total).toBe(4);
        for (let i = 3; i < 7; i++)
        {
            e = noter(e, { type: "sport", date: ajouterJours("2026-11-23", i), activite: "salle", minutes: 80,
                          difficulte: "intense" });
        }
        for (let i = 0; i < 7; i++)
        {
            e = noter(e, { type: "tache", date: ajouterJours("2026-11-23", i), quoi: "menage", minutes: 30 });
        }
        expect(budget(e, j).total).toBe(6);
    });

    it("says how much XP the next treat still needs, nothing once at the ceiling", () =>
    {
        const bonus = (cle: string, xp: number) =>
        {
            return finaliser(etatVide(j), { type: "bonus", date: j, cle, raison: cle }, xp);
        };
        const e = etatVide(j);
        expect(budget(e, j).xpProchain).toBe(250);
        expect(budget({ ...e, entrees: [bonus("a", 240)] }, j).xpProchain).toBe(10);
        // Right on the threshold the treat is earned and the count starts over
        expect(budget({ ...e, entrees: [bonus("a", 250)] }, j)).toMatchObject({ gagnes: 1, xpProchain: 250 });
        expect(budget({ ...e, entrees: [bonus("a", 750)] }, j)).toMatchObject({ total: 6, xpProchain: 0 });
    });

    it("counts the cappuccino as a treat and the espresso as free", () =>
    {
        let e = etatVide(j);
        e = noter(e, { type: "cafe", date: j, sorte: "expresso" });
        e = noter(e, { type: "cafe", date: j, sorte: "cappuccino" });
        e = noter(e, { type: "plaisir", date: j, plaisir: "pizza", cout: 2 });
        expect(budget(e, j).utilises).toBe(3);
    });


    it("protects a free screen quota and adds earned minutes", () =>
    {
        let e = etatVide(j);
        expect(ecrans(e, j).restant).toBe(20);
        e = noter(e, { type: "tache", date: j, quoi: "admin", minutes: 10 });
        e = noter(e, { type: "ecran", date: j, quoi: "webnovel", minutes: 20 });
        expect(ecrans(e, j)).toMatchObject({ gagne: 10, utilise: 20, restant: 10 });
    });
});

describe("streaks", () =>
{
    it("treats a week spent in a disruption mode as neutral", () =>
    {
        let e = etatVide("2026-11-02");
        for (let i = 0; i < 5; i++)
        {
            e = noter(e, { type: "pesee", date: ajouterJours("2026-11-02", i) });
        }
        e = { ...e, modes: [{ id: "f", mode: "famille", debut: "2026-11-09", fin: "2026-11-15", planifie: true }] };
        for (let i = 0; i < 5; i++)
        {
            e = noter(e, { type: "pesee", date: ajouterJours("2026-11-16", i) });
        }
        const s = series(e, "2026-11-23").find((x) => { return x.id === "pesee"; })!;
        expect(s.semaines).toBe(2);
        expect(s.total).toBe(2);
    });

    it("lists a habit kept the day before yesterday and missed yesterday, the case the bonus pays", () =>
    {
        let e = etatVide("2026-11-10");
        e = noter(e, { type: "tache", date: "2026-11-23", quoi: "menage", minutes: 15 });
        e = noter(e, { type: "tache", date: "2026-11-21", quoi: "admin", minutes: 15 });
        // Yesterday 24th : nothing. Today 25th : the weigh-in only
        e = noter(e, { type: "pesee", date: "2026-11-25" });
        const rater = aNePasRater(e, "2026-11-25");
        expect(rater).toContain("Ménage");
        expect(rater).not.toContain("Pesée");
        // Kept 4 days ago : already missed twice, no bonus left to promise
        expect(rater).not.toContain("Administratif");
        // What the banner promises, the comeback pays and only that
        const menage = noter(e, { type: "tache", date: "2026-11-25", quoi: "menage", minutes: 15 });
        const admin = noter(e, { type: "tache", date: "2026-11-25", quoi: "admin", minutes: 15 });
        expect(bonus(menage, "rattrapage:")).toEqual(["rattrapage:tache:menage:2026-11-25"]);
        expect(bonus(admin, "rattrapage:")).toEqual([]);
    });

    it("never takes a meal out of the plan for the habit kept", () =>
    {
        let e = etatVide("2026-11-10");
        e = noter(e, { type: "repas", date: "2026-11-23", niveau: "oui" });
        e = noter(e, { type: "repas", date: "2026-11-24", niveau: "non" });
        expect(aNePasRater(e, "2026-11-25")).toContain("Repas dans le cadre");
        expect(bonus(noter(e, { type: "repas", date: "2026-11-25", niveau: "oui" }), "rattrapage:"))
            .toEqual(["rattrapage:repas:2026-11-25"]);
        const horsCadre = noter(etatVide("2026-11-10"), { type: "repas", date: "2026-11-23", niveau: "non" });
        expect(bonus(noter(horsCadre, { type: "repas", date: "2026-11-25", niveau: "non" }), "rattrapage:")).toEqual([]);
    });

    it("validates a task day only from its 10 minute threshold", () =>
    {
        let e = etatVide("2026-11-23");
        for (let i = 0; i < 4; i++)
        {
            e = noter(e, { type: "tache", date: ajouterJours("2026-11-23", i), quoi: "menage", minutes: 5 });
        }
        const cible = { id: "menage", jours: 4 };
        expect(semaineCible(e, "2026-11-23", cible, "2026-12-01")).toMatchObject({ faits: 0, etat: "manquee" });
        for (let i = 0; i < 4; i++)
        {
            e = noter(e, { type: "tache", date: ajouterJours("2026-11-23", i), quoi: "menage", minutes: 5 });
        }
        expect(semaineCible(e, "2026-11-23", cible, "2026-12-01")).toMatchObject({ faits: 4, etat: "reussie" });
    });

    it("never fills a target with gestures made during a disruption", () =>
    {
        let e = etatVide("2026-11-23");
        e = { ...e, modes: [{ id: "v", mode: "voyage", debut: "2026-11-25", fin: "2026-11-29", planifie: false }] };
        e = noter(e, { type: "pesee", date: "2026-11-26" });
        e = noter(e, { type: "pesee", date: "2026-11-27" });
        const s = semaineCible(e, "2026-11-23", { id: "pesee", jours: 5 }, "2026-12-01");
        expect(s).toMatchObject({ attendus: 2, faits: 0, etat: "manquee" });
    });
});


describe("settlement", () =>
{
    it("is idempotent and grants one trend bonus per completed week", () =>
    {
        let e = etatVide("2026-11-02");
        e = { ...e, pesees: pesees("2026-10-20", 30, 100, -0.1) };
        const un = regler(e, "2026-11-20").etat;
        const deux = regler(un, "2026-11-20").etat;
        expect(bonus(deux, "tendance:")).toEqual(["tendance:2026-11-02", "tendance:2026-11-09"]);
        expect(deux.entrees.length).toBe(un.entrees.length);
    });


    it("celebrates a weight milestone only when crossed during use", () =>
    {
        let e = etatVide("2026-11-01");
        // A week at 106 kg before the install : 105 was crossed before, it earns nothing
        e = { ...e, pesees: [...pesees("2026-10-20", 7, 106, 0), ...pesees("2026-11-01", 20, 100.8, -0.1)] };
        const r = regler(e, "2026-11-20").etat;
        expect(bonus(r, "palier:")).toEqual(["palier:100"]);
    });


    it("opens a comeback quest after two silent days and closes it after three gestures", () =>
    {
        let e = etatVide("2026-11-10");
        e = noter(e, { type: "pesee", date: "2026-11-20" });
        e = regler(e, "2026-11-23").etat;
        expect(e.quetes.length).toBe(1);
        e = noter(e, { type: "pesee", date: "2026-11-23" });
        e = noter(e, { type: "yeux", date: "2026-11-23" });
        e = noter(e, { type: "tache", date: "2026-11-24", quoi: "admin", minutes: 10 });
        e = regler(e, "2026-11-24").etat;
        expect(bonus(e, "quete:")).toHaveLength(1);
        expect(champ(e.succes, "id")).toContain("retour");
    });

    it("proposes a budget review at the start of a new saga", () =>
    {
        let e = etatVide("2026-11-30");
        e = { ...e, pesees: pesees("2026-11-30", 42, 99, -0.1) };
        expect(sagaDu(e, "2027-01-11").numero).toBe(2);
        const r = propositionRevision(e, "2027-01-11")!;
        expect(r.plafond).toBe(7);
        expect(r.plancher).toBe(3);
    });

    it("takes one answer per saga, a second tap or another tab changes nothing", () =>
    {
        const e = { ...etatVide("2026-11-30"), pesees: pesees("2026-11-30", 42, 99, -0.1) };
        const r = propositionRevision(e, "2027-01-11")!;
        const une = repondreRevision(e, r, true, 5);
        expect(une.budget.revisions).toHaveLength(1);
        expect(repondreRevision(une, r, false, 6)).toBe(une);
        expect(repondreRevision(une, r, true, 7)).toBe(une);
        const refus = repondreRevision(e, r, false, 5);
        expect([refus.budget.plancher, refus.budget.plafond, refus.budget.revisions[0].raison])
            .toEqual([e.budget.plancher, e.budget.plafond, "Budget conservé"]);
    });

    it("lowers the ceiling on a stall only when it can, and says so", () =>
    {
        const stable = { ...etatVide("2026-11-30"), pesees: pesees("2026-11-30", 42, 90, 0) };
        for (const [plancher, plafond, attendu] of [[3, 6, 5], [3, 4, 4], [5, 5, 5]])
        {
            const e = { ...stable, budget: { plancher, plafond, revisions: [] } };
            const r = propositionRevision(e, "2027-01-11")!;
            expect([r.plancher, r.plafond]).toEqual([plancher, attendu]);
            expect(r.raison.includes("baisse")).toBe(attendu < plafond);
        }
    });
});

describe("levels", () =>
{
    it("levels up on the triangular curve", () =>
    {
        expect(niveau(0).niveau).toBe(1);
        expect(niveau(100).niveau).toBe(2);
        expect(niveau(299).niveau).toBe(2);
        expect(niveau(300).niveau).toBe(3);
    });
});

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

describe("auto challenges", () =>
{
    const base = (): Etat =>
    {
        const e = etatVide("2026-11-30");
        return { ...e, reglages: { debutSagas: "2026-12-01" },
                 sagas: [{ numero: 1, defis: [{ id: "d1", titre: "Une séance de natation", auto: "natation" },
                                              { id: "d2", titre: "Lire un livre papier en entier",
                                               auto: undefined }] }] };
    };

    it("validates a challenge proven by the journal, once", () =>
    {
        let e = noter(base(), { type: "sport", date: "2026-12-02", activite: "natation", minutes: 40,
                               difficulte: "moderee" });
        e = regler(e, "2026-12-02").etat;
        e = regler(e, "2026-12-03").etat;
        const defis = deType(e, "defi");
        expect(defis).toHaveLength(1);
        expect(defis[0]).toMatchObject({ defi: "d1", saga: 1 });
    });


    it("never validates a manual one nor an activity outside the saga", () =>
    {
        let e = noter(base(), { type: "sport", date: "2026-11-29", activite: "natation", minutes: 40,
                               difficulte: "moderee" });
        e = regler(e, "2026-12-02").etat;
        expect(deType(e, "defi")).toHaveLength(0);
        // A session inside the saga validates the tracked challenge, never the manual one beside it
        e = noter(e, { type: "sport", date: "2026-12-01", activite: "natation", minutes: 40, difficulte: "moderee" });
        e = regler(e, "2026-12-02").etat;
        expect(deType(e, "defi").map((x) => { return x.type === "defi" ? x.defi : ""; })).toEqual(["d1"]);
    });


    it("finds back a challenge picked before the catalogue had ids", () =>
    {
        const e = base();
        e.sagas[0].defis[0] = { id: "d1", titre: "Une séance d'escalade" };
        const f = regler(noter(e, { type: "sport", date: "2026-12-01", activite: "escalade", minutes: 60,
                                   difficulte: "intense" }), "2026-12-01").etat;
        expect(deType(f, "defi")).toMatchObject([{ defi: "d1" }]);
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


// A fake GitHub answering the contents API like the real one
interface FauxFichier { texte: string; sha: string }

function fauxGithub(prive: boolean, fichiers: Record<string, FauxFichier>)
{
    const ecritures: { chemin: string; texte: string }[] = [];
    const appel = vi.fn(async (adresse: string, init?: RequestInit) =>
    {
        const url = new URL(adresse);
        // A request elsewhere, or on another branch than the configured one, fails the test there
        if (url.host !== "api.github.com")
        {
            throw new Error(`hôte inattendu : ${url.host}`);
        }
        const json = (corps: unknown, statut = 200) => { return new Response(JSON.stringify(corps),
            { status: statut }); };
        if (url.pathname === "/repos/compte/donnees")
        {
            return json({ private: prive });
        }
        const chemin = decodeURIComponent(url.pathname.replace("/repos/compte/donnees/contents/", ""));
        if (init?.method === "PUT")
        {
            const corps = JSON.parse(String(init.body));
            expect(corps.branch).toBe("main");
            // Like GitHub : a write on a stale or missing sha of an existing file is a conflict
            if (fichiers[chemin] && corps.sha !== fichiers[chemin].sha)
            {
                return json({ message: "sha mismatch" }, 409);
            }
            const octets = Uint8Array.from(atob(corps.content), (c) => { return c.charCodeAt(0); });
            const texte = new TextDecoder().decode(octets);
            ecritures.push({ chemin, texte });
            fichiers[chemin] = { texte, sha: "neuf" };
            return json({});
        }
        expect(url.searchParams.get("ref")).toBe("main");
        const f = fichiers[chemin];
        if (!f)
        {
            return json({ message: "Not Found" }, 404);
        }
        const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(f.texte)));
        return json({ type: "file", sha: f.sha, encoding: "base64", content: b64 });
    });
    vi.stubGlobal("fetch", appel);
    return { ecritures, appel };
}

// Fake token shape to keep secret scanners quiet
const JETON = "jeton-de-test-31337";
const ENTETE = "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie";

function etatSynchro(): Etat
{
    return { ...etatVide("2026-11-20"), sync: { jeton: JETON, depot: "compte/donnees", branche: "main", profil: "alice",
        cheminEtat: "data/saga_etat.json", cheminCsv: "data/journal_quotidien.csv" } };
}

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


describe("settings bounds", () =>
{
    it("refuses the values that break a computation", () =>
    {
        expect(reglageValide("xpParCentime", 0)).toBe(false);
        expect(reglageValide("xpParPlaisir", -5)).toBe(false);
        expect(reglageValide("ecranBase", 0)).toBe(true);
        expect(reglageValide("dateCible", "demain")).toBe(false);
        expect(reglageValide("dateCible", "2030-05-01")).toBe(true);
        // Personal targets may stay empty, a rate never
        expect(reglageValide("poidsCible", null)).toBe(true);
        expect(reglageValide("xpParCentime", null)).toBe(false);
        expect(reglageValide("accord", "m")).toBe(true);
        expect(reglageValide("accord", "x")).toBe(false);
    });

    it("ships no personal target and starts the sagas on the install week", () =>
    {
        const e = etatVide("2026-11-26");
        expect(reglages(e)).toMatchObject({ poidsCible: null, poidsCibleLong: null, dateCible: null });
        expect(sagaDu(e, "2026-11-23")).toMatchObject({ numero: 1, debut: "2026-11-23", avant: false });
        const plus = { ...e, reglages: { debutSagas: "2026-12-01" } };
        expect(sagaDu(plus, "2026-11-27").avant).toBe(true);
    });

    it("titles the ranks and achievements in the profile's gender", () =>
    {
        const e = etatVide("2026-11-26");
        expect(rang(e, 1)).toBe("Apprentie");
        expect(rang({ ...e, reglages: { accord: "m" } }, 1)).toBe("Apprenti");
        const s = SUCCES.find((x) => { return x.id === "foyer-20"; })!;
        expect(titreSucces({ ...e, reglages: { accord: "m" } }, s)).toBe("Gardien du foyer");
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


describe("scoring again after a deletion", () =>
{
    it("keeps the chore cap when part of a cumul is deleted", () =>
    {
        const j = "2026-11-25";
        let e = etatVide(j);
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 10, heure: "08:00" });
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 20, heure: "09:00" });
        const premiere = e.entrees[0];
        e = rebaremer({ ...e, entrees: e.entrees.filter((x) => { return x.id !== premiere.id; }) }, j, [premiere]);
        e = noter(e, { type: "tache", date: j, quoi: "menage", minutes: 10, heure: "10:00" });
        let xp = 0;
        let ecran = 0;
        for (const x of e.entrees)
        {
            xp += x.xp;
            ecran += x.gainEcran;
        }
        expect(xp).toBe(25);
        expect(ecran).toBe(10);
    });

    it("pays a capped session back once the session that filled the cap is deleted", () =>
    {
        const j = "2026-11-25";
        let e = noter(etatVide(j), { type: "sport", date: j, activite: "salle", minutes: 240, difficulte: "intense",
                                     heure: "08:00" });
        e = noter(e, { type: "sport", date: j, activite: "salle", minutes: 60, difficulte: "intense", heure: "18:00" });
        expect(champ(e.entrees, "xp")).toEqual([120, 0]);
        const erreur = e.entrees[0];
        const sans = { ...e, entrees: e.entrees.filter((x) => { return x.id !== erreur.id; }) };
        expect(champ(rebaremer(sans, j, [erreur]).entrees, "xp")).toEqual([90]);
        // Verify merging without the deleted line doesn't raise points
        expect(champ(rebaremer(sans, j).entrees, "xp")).toEqual([0]);
    });

    it("keeps the points a deletion gave back through the merge with the older copy", () =>
    {
        const j = "2026-11-25";
        let ancien = noter(etatVide(j), { type: "sport", date: j, activite: "salle", minutes: 240,
                                          difficulte: "intense", heure: "08:00" });
        ancien = noter(ancien, { type: "sport", date: j, activite: "salle", minutes: 60, difficulte: "intense",
                                 heure: "18:00" });
        const erreur = ancien.entrees[0];
        const ici = rebaremer({ ...ancien, entrees: ancien.entrees.filter((x) => { return x.id !== erreur.id; }),
                                supprimes: [erreur.id] }, j, [erreur]);
        for (const f of [fusionner(ici, ancien), fusionner(ancien, ici)])
        {
            expect(champ(f.entrees, "xp")).toEqual([90]);
        }
    });

    it("pays the threshold 2 devices reach together, as one device would", () =>
    {
        const j = "2026-11-25";
        const tache = (e: Etat, heure: string) =>
        {
            return noter(e, { type: "tache", date: j, quoi: "menage", minutes: 5, heure });
        };
        const total = (e: Etat) =>
        {
            let xp = 0;
            let ecran = 0;
            for (const x of e.entrees)
            {
                xp += x.xp;
                ecran += x.gainEcran;
            }
            return [xp, ecran];
        };
        const seul = tache(tache(etatVide(j), "08:00"), "09:00");
        const a = tache(etatVide(j), "08:00");
        const b = tache(etatVide(j), "09:00");
        expect(total(fusionner(a, b))).toEqual(total(seul));
        expect(total(fusionner(b, a))).toEqual(total(seul));
    });

    it("hands out what the deleted line freed once, however loose the scale is now", () =>
    {
        const j = "2026-11-25";
        const seance = (id: string, heure: string, xp: number): Entree =>
        {
            return { id, type: "sport", activite: "salle", minutes: 60, difficulte: "intense", date: j, heure, xp,
                     or: 0, gainEcran: 0, domaine: "corps" };
        };
        const e = { ...etatVide(j), entrees: [seance("b", "09:00", 0), seance("c", "10:00", 0)] };
        expect(champ(rebaremer(e, j, [seance("a", "08:00", 10)]).entrees, "xp")).toEqual([10, 0]);
    });

    it("returns the same state when no point moves", () =>
    {
        const e = noter(etatVide("2026-11-25"), { type: "yeux", date: "2026-11-25" });
        expect(rebaremer(e, "2026-11-25")).toBe(e);
    });
});


describe("trend band and punctuality", () =>
{
    it("gives no band bonus above 1 kg a week", () =>
    {
        expect(zone(-1.1)).toBe("vive");
        expect(zone(-1)).toBe("bande");
        let e = etatVide("2026-11-02");
        e = { ...e, pesees: pesees("2026-10-20", 30, 100, -1.1 / 7) };
        expect(bonus(regler(e, "2026-11-20").etat, "tendance:")).toEqual([]);
    });

    it("counts the 4 days out of 5 on working days only", () =>
    {
        let e = etatVide("2026-11-23");
        for (const d of ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"])
        {
            e = noter(e, { type: "ponctuel", date: d });
        }
        expect(bonus(regler(e, "2026-12-01").etat, "ponctuel:")).toEqual([]);
        e = noter(e, { type: "ponctuel", date: "2026-11-24" });
        e = noter(e, { type: "ponctuel", date: "2026-11-25" });
        expect(bonus(regler(e, "2026-12-01").etat, "ponctuel:")).toEqual(["ponctuel:2026-11-23"]);
    });

    it("needs the threshold for the 20 days of chores", () =>
    {
        let e = etatVide("2026-11-01");
        for (let i = 0; i < 20; i++)
        {
            e = noter(e, { type: "tache", date: ajouterJours("2026-11-01", i), quoi: "menage", minutes: 5 });
        }
        const foyer = SUCCES.find((s) => { return s.id === "foyer-20"; })!;
        expect(foyer.test(e, "2026-11-30")).toBe(false);
        // 5 more minutes each day reach the threshold : now it's earned
        for (let i = 0; i < 20; i++)
        {
            e = noter(e, { type: "tache", date: ajouterJours("2026-11-01", i), quoi: "menage", minutes: 5 });
        }
        expect(foyer.test(e, "2026-11-30")).toBe(true);
    });
});


describe("lines read back, caps across merges and overlapping modes", () =>
{
    const base = etatVide("2026-11-20");

    it("drops lines missing what their kind needs, and impossible days", () =>
    {
        const lignes = [
            { id: "a", type: "tache", date: "2026-11-02", minutes: 10 },
            { id: "b", type: "plaisir", date: "2026-11-02", plaisir: "pizza" },
            { id: "c", type: "tache", date: "2026-11-02", minutes: 10, quoi: "toString" },
            { id: "d", type: "inconnu", date: "2026-11-02" },
            { id: "e", type: "yeux", date: "2027-02-31" },
            { id: "f", type: "tache", date: "2026-11-02", minutes: 10, quoi: "menage" },
        ];
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: lignes }), "2026-11-30");
        expect(champ(e.entrees, "id")).toEqual(["f"]);
        expect(reglageValide("dateCible", "2027-02-31")).toBe(false);
    });

    it("refuses weights no scale gives, from the csv as from a backup", () =>
    {
        expect(lireCsv("2026-11-24,1e300,,,,,,,sure\n2026-11-25,98.2,,,,,,,sure\n")).toHaveLength(1);
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [],
            pesees: [{ date: "2026-11-24", poids: 1e300, maj: 1 }] }), "2026-11-30");
        expect(e.pesees).toEqual([]);
    });

    it("keeps the steps ticked on each device", () =>
    {
        const p = { id: "p", titre: "Article", domaine: "forge" as const, maj: 1,
                    etapes: [{ id: "s1", titre: "Intro" }, { id: "s2", titre: "Fin" }] };
        const a = { ...p, maj: 2, etapes: [{ id: "s1", titre: "Intro", faite: "2026-12-01", maj: 2 }, p.etapes[1]] };
        const b = { ...p, maj: 3, etapes: [p.etapes[0], { id: "s2", titre: "Fin", faite: "2026-12-02", maj: 3 }] };
        // Through JSON like a real reload and sync : the step stamps must survive the reading
        const relu = (p: typeof a) => { return etatDepuis(JSON.stringify({ ...base, projets: [p] }), "2026-12-03"); };
        for (const m of [fusionner(relu(a), relu(b)), fusionner(relu(b), relu(a))])
        {
            expect(m.projets[0].etapes.map((s) => { return s.faite; })).toEqual(["2026-12-01", "2026-12-02"]);
        }
    });

    it("holds the sport cap through a second merge, from either side", () =>
    {
        const j = "2026-11-25";
        const a = noter(base, { type: "sport", date: j, activite: "salle", minutes: 80, difficulte: "intense",
                               heure: "08:00" });
        const b = noter(base, { type: "sport", date: j, activite: "natation", minutes: 80, difficulte: "intense",
                                heure: "18:00" });
        const premiere = fusionner(a, b);
        for (const f of [fusionner(b, premiere), fusionner(a, premiere), fusionner(premiere, b)])
        {
            expect(champ(f.entrees, "xp")).toEqual([120, 0]);
        }
    });

    it("keeps the monthly gold ceiling, alone and across devices", () =>
    {
        let e: Etat = { ...etatVide("2026-11-20"), reglages: { plafondOrMois: 5 } };
        e = noter(e, { type: "pesee", date: "2026-11-23" });
        e = noter(e, { type: "yeux", date: "2026-11-23" });
        e = noter(e, { type: "pesee", date: "2026-11-25" });
        let or = 0;
        for (const x of e.entrees)
        {
            or += x.or;
        }
        // 2 + 1 + 2 cents reach the ceiling exactly, the comeback bonus on top gets none
        expect(or).toBe(5);
        expect(bonus(e, "rattrapage:")).toHaveLength(1);
        const r: Etat = { ...base, reglages: { plafondOrMois: 50 } };
        const a = noter(r, { type: "sport", date: "2026-11-21", activite: "salle", minutes: 100,
                            difficulte: "moderee" });
        const b = noter(r, { type: "sport", date: "2026-11-22", activite: "salle", minutes: 100,
                            difficulte: "moderee" });
        let total = 0;
        for (const x of fusionner(a, b).entrees)
        {
            total += x.or;
        }
        expect(total).toBe(50);
    });

    it("picks the same mode on every device when two overlap", () =>
    {
        const v = { id: "v", mode: "voyage" as const, debut: "2026-11-20", fin: "2026-11-30", planifie: false, maj: 1 };
        const m = { id: "m", mode: "malade" as const, debut: "2026-11-24", fin: "2026-11-26", planifie: false, maj: 2 };
        const un = fusionner({ ...base, modes: [v] }, { ...base, modes: [m] });
        const deux = fusionner({ ...base, modes: [m] }, { ...base, modes: [v] });
        expect(modeDu(un, "2026-11-25")).toBe("malade");
        expect(modeDu(deux, "2026-11-25")).toBe("malade");
    });

    it("still shows the current week when the clock is before the creation day", () =>
    {
        const s = series(etatVide("2026-11-30"), "2026-11-29");
        expect(s[0].courante).toBeDefined();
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


describe("imported settings, twice-held csv days and unticked steps", () =>
{
    const base = etatVide("2026-11-20");

    it("never takes sync settings from an imported file", () =>
    {
        const json = JSON.stringify({ version: 1, entrees: [], sync: { jeton: "jeton-attaquant", depot: "pirate/donnees",
            branche: "main", cheminEtat: "a.json", cheminCsv: "" } });
        expect(etatDepuis(json, "2026-11-30").sync).toBeUndefined();
        expect(etatDepuis(json, "2026-11-30", true).sync?.depot).toBe("pirate/donnees");
    });

    it("corrects every line of a day the notebook holds twice", () =>
    {
        const csv = `${ENTETE}\n2026-11-24,98,,,,,,,sure\n2026-11-24,102,,,,,,,sure\n2026-11-24,106,,,,,,,sure\n`;
        const r = completerCsv(csv, [{ date: "2026-11-24", poids: 90, maj: 2 }]);
        expect(lireCsv(r.csv).map((p) => { return p.poids; })).toEqual([90]);
        expect(r.corrigees).toEqual(["2026-11-24"]);
    });

    it("drops a treat whose cost no catalogue gives", () =>
    {
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [
            { id: "a", type: "plaisir", date: "2026-11-02", plaisir: "pizza", cout: 1e100 },
            { id: "b", type: "sport", date: "2026-11-02", activite: "salle", difficulte: "faible", minutes: 1e9 }] }),
            "2026-11-30");
        expect(e.entrees).toEqual([]);
    });

    it("takes back the points of a step unticked on the other device", () =>
    {
        const j = "2026-12-01";
        const p = { id: "p", titre: "Article", domaine: "forge" as const, maj: 1, etapes: [{ id: "s",
            titre: "Intro" }] };
        const a = { ...base, projets: [{ ...p, etapes: [{ id: "s", titre: "Intro", maj: 9 }] }] };
        const b = noter({ ...base, projets: [{ ...p, etapes: [{ id: "s", titre: "Intro", faite: j, maj: 5 }] }] },
                        { type: "etape", date: j, projet: "p", etape: "s" });
        for (const f of [fusionner(a, b), fusionner(b, a)])
        {
            expect(deType(f, "etape")).toEqual([]);
        }
    });

    it("never raises a past line when a setting was loosened since", () =>
    {
        const j = "2026-11-25";
        let e: Etat = noter(base, { type: "dehors", date: j, minutes: 30 });
        expect(e.entrees[0].xp).toBe(0);
        e = { ...e, reglages: { dehorsObjectif: 30 } };
        expect(rebaremer(e, j).entrees[0].xp).toBe(0);
    });
});


describe("days before the install, budget reviews read back and prototype keys", () =>
{
    it("expects nothing from the days before the app was installed", () =>
    {
        // Installed on Friday the 27th, weighed Friday, Saturday and Sunday
        let e = etatVide("2026-11-27");
        for (const d of ["2026-11-27", "2026-11-28", "2026-11-29"])
        {
            e = noter(e, { type: "pesee", date: d });
        }
        expect(semaineCible(e, "2026-11-23", { id: "pesee", jours: 5 },
                            "2026-11-30")).toMatchObject({ etat: "reussie" });
    });

    it("keeps a budget review within what a reload reads back", () =>
    {
        let e = etatVide("2026-10-01");
        e = { ...e, reglages: { debutSagas: "2026-10-01" }, budget: { plancher: 20, plafond: 20, revisions: [] },
              pesees: pesees("2026-10-01", 42, 100, -0.25) };
        const r = propositionRevision(e, "2026-11-12")!;
        expect(r.plancher).toBeLessThanOrEqual(20);
        expect(r.plafond).toBeLessThanOrEqual(20);
    });

    it("drops a line whose kind only exists on the prototype", () =>
    {
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [{ id: "a", type: "toString", date: "2026-11-02" },
            { id: "b", type: "constructor", date: "2026-11-02" }] }), "2026-11-30");
        expect(e.entrees).toEqual([]);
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


describe("days, hours and handwritten csv lines", () =>
{
    it("reads days of the 2000s only and well formed hours", () =>
    {
        expect(estJour("1000-01-01")).toBe(false);
        expect(estJour("9999-12-31")).toBe(false);
        expect(estJour("2026-11-27")).toBe(true);
        expect(estHeure("9:00")).toBe(false);
        expect(estHeure("09:00")).toBe(true);
        expect(estHeure("24:00")).toBe(false);
        const e = etatDepuis(JSON.stringify({ version: 1, creeLe: "1000-01-01", entrees: [
            { id: "a", type: "yeux", date: "2026-11-02", heure: "9:00", or: 1e300 }] }), "2026-11-30");
        expect(e.creeLe).toBe("2026-11-30");
        expect(e.entrees[0]).toMatchObject({ heure: "00:00", or: 1000 });
    });

    it("takes the arrival hour as a setting, empty by default", () =>
    {
        expect(reglages(etatVide("2026-11-26")).heureArrivee).toBeNull();
        expect(reglageValide("heureArrivee", "08:30")).toBe(true);
        expect(reglageValide("heureArrivee", "8h30")).toBe(false);
        expect(reglageValide("heureArrivee", null)).toBe(true);
    });

    it("reads a quoted decimal comma from the notebook", () =>
    {
        const p = lireCsv('2026-11-24,"98,0",,,,,,,sure\n2026-11-25,97.5,"31,5",,,,,,sure\n');
        expect(p.map((x) => { return [x.poids, x.fat]; })).toEqual([[98, undefined], [97.5, 31.5]]);
    });

    it("never makes a handwritten line without source removable by correcting it", () =>
    {
        const csv = `${ENTETE}\n2026-11-24,70.7,,,,,,,\n`;
        const corrige = completerCsv(csv, [{ date: "2026-11-24", poids: 98, maj: 2 }]).csv;
        expect(corrige).toContain("2026-11-24,98.0,,,,,,,\n");
        expect(completerCsv(corrige, [], ["2026-11-24"]).retirees).toEqual([]);
    });
});


describe("body shares and screen minutes read back", () =>
{
    it("bounds the body shares and the screen minutes read back", () =>
    {
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [
            { id: "a", type: "yeux", date: "2026-11-02", gainEcran: 1e9 }],
            pesees: [{ date: "2026-11-02", poids: 80, fat: 250, eau: 55, maj: 1 }] }), "2026-11-30");
        expect(e.entrees[0].gainEcran).toBe(60);
        expect([e.pesees[0].fat, e.pesees[0].eau]).toEqual([undefined, 55]);
    });
});


describe("notebook csv, read and written", () =>
{
    it("never imports back a day deleted in the app", () =>
    {
        const e = { ...etatVide("2026-11-20"), pesees: [{ date: "2026-11-23", poids: 70.9, maj: 4 }],
                    peseesRetirees: [{ date: "2026-11-24", maj: 5 }] };
        const r = importerHistorique(e, lireCsv(`${ENTETE}\n2026-11-23,71.0,,,,,,,sure\n`
            + "2026-11-24,70.7,,,,,,,appli\n2026-11-25,70.4,,,,,,,sure\n"));
        expect(r.n).toBe(1);
        expect(r.etat.pesees.map((p) => { return [p.date, p.poids]; })).toEqual([["2026-11-23", 70.9],
                                                                               ["2026-11-25", 70.4]]);
    });

    it("leaves a line written with a decimal comma as it is when its value holds", () =>
    {
        const csv = `${ENTETE}\n2026-11-24,"70,7","24,0",,,,,,sure\n`;
        const c = completerCsv(csv, [{ date: "2026-11-24", poids: 70.7, fat: 24, maj: 2 }]);
        expect(c.corrigees).toEqual([]);
        expect(c.csv).toBe(csv);
    });

    it("leaves a line with an unpaired quote as written, the app's line before it, once", () =>
    {
        const casse = '2026-11-25,"70,7,,,,,98.5,98.0,sure';
        const pesee = [{ date: "2026-11-25", poids: 98, maj: 2 }];
        const c = completerCsv(`${ENTETE}\n${casse}\n`, pesee);
        expect(c.csv.split("\n").slice(1, 3)).toEqual(["2026-11-25,98.0,,,,,,,appli", casse]);
        expect(c.douteuses).toEqual(["2026-11-25"]);
        expect(completerCsv(c.csv, pesee).csv).toBe(c.csv);
        const retiree = completerCsv(c.csv, [], ["2026-11-25"]).csv;
        expect(retiree).toContain(casse);
        expect(retiree).not.toContain("appli");
        // A sound line of the same day further down already carries the value
        const apres = completerCsv(`${ENTETE}\n${casse}\n2026-11-25,98.2,,,,,,,sure\n`, pesee).csv;
        expect(apres.split("\n").filter((l) => { return l.startsWith("2026-11-25"); })).toHaveLength(2);
    });

    it("keeps a note written over 2 lines in one record, sorted and read as one", () =>
    {
        const note = '2026-11-24,70.7,,,,,,,"matin\naprès sport"';
        const c = completerCsv(`${ENTETE}\n${note}\n`, [{ date: "2026-11-25", poids: 70.4, maj: 2 }]);
        expect(c.csv).toBe(`${ENTETE}\n${note}\n2026-11-25,70.4,,,,,,,appli\n`);
        expect(lireCsv(c.csv).map((p) => { return [p.date, p.poids]; })).toEqual([["2026-11-24", 70.7],
                                                                                  ["2026-11-25", 70.4]]);
        // The same file saved with Windows line ends keeps them inside the note too
        const crlf = completerCsv(`${ENTETE}\r\n${note.replace("\n", "\r\n")}\r\n`, []).csv;
        expect(crlf).toBe(`${ENTETE}\r\n${note.replace("\n", "\r\n")}\r\n`);
    });

    it("takes a first line holding a day for a weigh-in, not for a header", () =>
    {
        const c = completerCsv("2026-11-25,70.4,,,,,,,sure\n", [{ date: "2026-11-24", poids: 70.7, maj: 2 }]);
        expect(c.csv.split("\n").slice(0, 3)).toEqual([ENTETE, "2026-11-24,70.7,,,,,,,appli",
                                                       "2026-11-25,70.4,,,,,,,sure"]);
    });
});


describe("what the screen tells is what it gives", () =>
{
    // Draws in order : a surprise, on the screen side, then the XP amount
    const tirages = (...v: number[]) => { let i = 0; return () => { return v[i++] ?? 0.99; }; };

    it("gives a surprise only the screen minutes left under the day's cap", () =>
    {
        const j = "2026-11-25";
        const gain = (n: number): Entree =>
        {
            return { id: "g" + n, type: "bonus", cle: "k" + n, raison: "r", date: j, heure: "08:00", xp: 0, or: 0,
                     gainEcran: n, domaine: "esprit" };
        };
        const surprise = (e: Etat) =>
        {
            return enregistrer(e, { type: "yeux", date: j }, tirages(0.01, 0.1, 0.5)).entrees
                .find((x) => { return x.type === "bonus" && x.cle.startsWith("surprise:"); })!;
        };
        const presque = surprise({ ...etatVide(j), entrees: [gain(35)] });
        expect([presque.gainEcran, (presque as { raison: string }).raison]).toEqual([5,
            "Surprise : 5 min d'écran offertes"]);
        const plein = surprise({ ...etatVide(j), entrees: [gain(40)] });
        expect([plein.gainEcran, plein.xp > 0]).toEqual([0, true]);
    });

    it("says less than a week rather than 0 weeks", () =>
    {
        expect([dureeEnSemaines(3), dureeEnSemaines(7), dureeEnSemaines(30)])
            .toEqual(["moins d'une semaine", "1 semaine", "4 semaines"]);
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


describe("what the user may take back", () =>
{
    it("never merges a backup of another profile", () =>
    {
        const alice = { ...etatVide("2026-11-20"), profil: "alice" };
        const bob = { ...etatVide("2026-11-20"), profil: "bob" };
        expect(() => { return importerSauvegarde(alice, bob); }).toThrow(/profil bob, pas de alice/);
        expect(importerSauvegarde(alice, { ...alice }).profil).toBe("alice");
        expect(importerSauvegarde(etatVide("2026-11-20"), bob).profil).toBe("bob");
    });

    it("keeps the delete button off bonuses and off challenges the journal checks", () =>
    {
        const e = { ...etatVide("2026-11-20"), sagas: [{ numero: 1, defis: [
            { id: "auto", titre: "Une randonnée de 3 h ou plus", auto: "rando-3h" },
            { id: "main", titre: "Finir un webnovel déjà commencé", auto: "webnovel" }] }] };
        const ligne = (defi: string): Entree =>
        {
            return { id: defi, type: "defi", saga: 1, defi, date: "2026-11-21", heure: "09:00", xp: 60, or: 0,
                     gainEcran: 0, domaine: "esprit" };
        };
        expect(supprimable(ligne("auto"), e)).toBe(false);
        expect(supprimable(ligne("main"), e)).toBe(true);
        expect(supprimable({ ...ligne("x"), type: "bonus", cle: "k", raison: "r" } as Entree, e)).toBe(false);
        expect(supprimable({ ...ligne("y"), type: "yeux" } as Entree, e)).toBe(true);
    });
});


describe("a period read back field by field", () =>
{
    it("drops what isn't a period and keeps only the fields it knows", () =>
    {
        const e = etatDepuis(JSON.stringify({ version: 1, entrees: [
            { id: "n", type: "yeux", date: "2026-11-02", note: { a: 1 } }], modes: [
            { id: "a", mode: "voyage", debut: "2026-11-02", fin: "2026-11-05", libelle: { a: 1 }, maj: "abc", x: 1 },
            { id: "b", mode: "voyage", debut: "2026-11-05", fin: "2026-11-02" }] }), "2026-11-30");
        expect(e.modes).toEqual([{ id: "a", mode: "voyage", debut: "2026-11-02", fin: "2026-11-05", planifie: false }]);
        expect("note" in e.entrees[0]).toBe(false);
        const s = etatDepuis(JSON.stringify({ version: 1, entrees: [{ id: "s", type: "sport", date: "2026-11-02",
            activite: "salle", minutes: 30, difficulte: "faible", pirate: "x", xp: 10 }] }), "2026-11-30").entrees[0];
        expect("pirate" in s).toBe(false);
        expect(s).toMatchObject({ activite: "salle", minutes: 30, difficulte: "faible", xp: 10 });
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


describe("a plan pays once it begins", () =>
{
    it("rewards a planned trip on its first day, never at the declaration", () =>
    {
        const e = { ...etatVide("2026-11-20"), modes: [{ id: "t", mode: "voyage" as const, debut: "2026-12-05",
                                                          fin: "2026-12-08", planifie: true }] };
        const avant = regler(e, "2026-11-25").etat;
        expect(bonus(avant, "prepa:")).toEqual([]);
        expect(champ(avant.succes, "id")).not.toContain("prevoyante");
        const pendant = regler(avant, "2026-12-05").etat;
        const prepa = deType(pendant, "bonus").filter((x) => { return x.type === "bonus" && x.cle === "prepa:t"; });
        expect(champ(prepa, "date")).toEqual(["2026-12-05"]);
        expect(champ(pendant.succes, "id")).toContain("prevoyante");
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
