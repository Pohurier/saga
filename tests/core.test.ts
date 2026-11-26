import { describe, expect, it } from "vitest";
import type { Entree, Etat, Pesee } from "../src/core/types";
import { etatDepuis, etatVide, fusionner, modeDu } from "../src/core/etat";
import { enregistrer, type Brouillon } from "../src/core/regles";
import { budget, ecrans, niveau, series, aNePasRater, sagaDu } from "../src/core/bilan";
import { regler, propositionRevision } from "../src/core/reglement";
import { pente, zone, moyenne7 } from "../src/core/tendance";
import { completerCsv, lireCsv, urlApi } from "../src/core/sync";
import { ajouterJours, lundi } from "../src/core/dates";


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

    it("lists the habits missed yesterday", () =>
    {
        let e = etatVide("2026-11-20");
        e = noter(e, { type: "pesee", date: "2026-11-25" });
        expect(aNePasRater(e, "2026-11-25")).not.toContain("Pesée");
        expect(aNePasRater(e, "2026-11-25")).not.toContain("Ménage");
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
        e = { ...e, pesees: pesees("2026-11-01", 20, 100.8, -0.1) };
        const r = regler(e, "2026-11-20").etat;
        expect(bonus(r, "palier:")).toContain("palier:100");
        expect(bonus(r, "palier:")).not.toContain("palier:95");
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

// TODO : nothing drives synchroniser() end to end with a stubbed fetch, only its pieces
// (csv, byte order mark, token host) are covered, the round trip itself isn't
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
        expect(() => { return etatDepuis('{"version": 2, "entrees": []}', "2026-11-30"); }).toThrow(refus);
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
        expect(m.projets[0]).toMatchObject({ titre: "Article corrigé", etapes: [{ id: "s", titre: "Intro" }] });
    });

    it("merges custom treats and their deletions", () =>
    {
        const a = etatVide("2026-11-30");
        const m = fusionner({ ...a, plaisirs: [{ id: "x", libelle: "Burger", cout: 2 }] },
                            { ...a, plaisirs: [{ id: "y", libelle: "Crêpe", cout: 1 }], supprimes: ["x"] });
        expect(champ(m.plaisirs, "libelle")).toEqual(["Crêpe"]);
    });
});
