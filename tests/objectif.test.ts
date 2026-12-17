import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Etat } from "../src/core/types";
import { etatVide } from "../src/core/etat";
import { ecrans } from "../src/core/bilan";
import { deblocageLecture, delaiFinLecture, essentielsManquants, lectureLibre, objectifDuJour,
        veilleAOuvrir } from "../src/core/objectif";
import type { Brouillon } from "../src/core/regles";
import { noter } from "./aides";

const J = "2026-12-16";
const HIER = "2026-12-15";


// A line typed at that very moment, its hour read from the clock as the app does
function a(e: Etat, quand: Date, b: Brouillon): Etat
{
    vi.setSystemTime(quand);
    return noter(e, b);
}


function journee(lignes: Brouillon[], depart: Etat = etatVide("2026-12-01")): Etat
{
    let e = depart;
    for (const b of lignes)
    {
        e = noter(e, b);
    }
    return e;
}

// Every case of the goal, the last one typed at 18:40
const COMPLETE: Brouillon[] = [
    { type: "pesee", date: J, heure: "07:10" },
    { type: "tache", date: J, quoi: "menage", minutes: 10, heure: "09:00" },
    { type: "tache", date: J, quoi: "admin", minutes: 15, heure: "11:00" },
    { type: "dehors", date: J, minutes: 30, heure: "12:30" },
    { type: "repas", date: J, niveau: "non", heure: "13:00" },
    { type: "tache", date: J, quoi: "projet", minutes: 10, heure: "18:40" },
];


describe("daily goal and free reading", () =>
{
    // Lines keep the moment they're typed : the clock stays on the evening of J, else the suite
    // would read every line as typed late from tomorrow on
    beforeEach(() =>
    {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(2026, 11, 16, 23, 30));
    });
    afterEach(() => { vi.useRealTimers(); });

    it("ticks its cases from the journal, a meal answered no included", () =>
    {
        const e = journee(COMPLETE);
        expect(objectifDuJour(e, J).atteint).toBe(true);
        const sansProjet = journee(COMPLETE.slice(0, 5));
        const o = objectifDuJour(sansProjet, J);
        expect(o.atteint).toBe(false);
        expect(o.cases.filter((c) => { return !c.fait; }).map((c) => { return c.id; })).toEqual(["projet"]);
    });

    it("wants each chore at 10 minutes and 30 minutes outside, or any sport", () =>
    {
        const court = journee([...COMPLETE.slice(0, 5), { type: "tache", date: J, quoi: "projet", minutes: 5,
                                                         heure: "19:00" }]);
        expect(objectifDuJour(court, J).atteint).toBe(false);
        const peuDehors = journee(COMPLETE.map((b) => { return b.type === "dehors" ? { ...b, minutes: 15 } : b; }));
        expect(objectifDuJour(peuDehors, J).atteint).toBe(false);
        const sport = journee([...COMPLETE.filter((b) => { return b.type !== "dehors"; }),
            { type: "sport", date: J, activite: "marche", minutes: 10, difficulte: "faible", heure: "20:00" }]);
        expect(deblocageLecture(sport, J)?.heure).toBe("20:00");
    });

    it("unlocks at the hour of the line that ticked the last case, in the order they were typed", () =>
    {
        expect(deblocageLecture(journee(COMPLETE), J)?.heure).toBe("18:40");
        // Typed in another order, the same lines unlock at the latest one
        expect(deblocageLecture(journee([...COMPLETE].reverse()), J)?.heure).toBe("18:40");
        expect(deblocageLecture(journee(COMPLETE.slice(1)), J)).toBeNull();
    });

    it("frees reading from the unlock until midnight, or until the profile's end hour", () =>
    {
        const e = journee(COMPLETE);
        expect(lectureLibre(e, J, "18:39")).toBe(false);
        expect(lectureLibre(e, J, "18:40")).toBe(true);
        expect(lectureLibre(e, J, "23:59")).toBe(true);
        const coucher = { ...e, reglages: { finLectureLibre: "22:30" } };
        expect(lectureLibre(coucher, J, "22:29")).toBe(true);
        expect(lectureLibre(coucher, J, "22:30")).toBe(false);
        // An end hour in the night stands for midnight, the day stops there
        expect(lectureLibre({ ...e, reglages: { finLectureLibre: "00:30" } }, J, "23:00")).toBe(true);
    });

    it("counts the webnovel read before the unlock and not after, a game always", () =>
    {
        const e = journee([
            { type: "ecran", date: J, quoi: "webnovel", minutes: 20, heure: "08:00" },
            ...COMPLETE,
            { type: "ecran", date: J, quoi: "webnovel", minutes: 30, heure: "21:00" },
            { type: "ecran", date: J, quoi: "jeu", minutes: 10, heure: "21:30" },
        ]);
        const ec = ecrans(e, J);
        expect(ec.libreDepuis).toBe("18:40");
        expect(ec.utilise).toBe(30);
        const tot = { ...e, reglages: { finLectureLibre: "20:00" } };
        expect(ecrans(tot, J).utilise).toBe(60);
    });

    it("never frees the day before from a case completed the morning after", () =>
    {
        let e = journee(COMPLETE.slice(0, 5).map((b) => { return { ...b, date: HIER }; }));
        e = a(e, new Date(2026, 11, 15, 21, 0), { type: "ecran", date: HIER, quoi: "webnovel", minutes: 30 });
        e = a(e, new Date(2026, 11, 16, 8, 0), { type: "tache", date: HIER, quoi: "projet", minutes: 10 });
        expect(objectifDuJour(e, HIER).atteint).toBe(true);
        expect(deblocageLecture(e, HIER)).toBeNull();
        expect(ecrans(e, HIER).utilise).toBe(30);
        // Reading noted for yesterday from the Hier view stays paid as well
        e = a(e, new Date(2026, 11, 16, 8, 5), { type: "ecran", date: HIER, quoi: "webnovel", minutes: 10 });
        expect(ecrans(e, HIER).utilise).toBe(40);
    });

    it("keeps reading typed in the unlock's minute but before it paid, and frees what follows", () =>
    {
        let e = journee(COMPLETE.slice(0, 5));
        e = a(e, new Date(2026, 11, 16, 18, 40, 10), { type: "ecran", date: J, quoi: "webnovel", minutes: 20 });
        e = a(e, new Date(2026, 11, 16, 18, 40, 50), { type: "tache", date: J, quoi: "projet", minutes: 10 });
        expect(ecrans(e, J).libreDepuis).toBe("18:40");
        expect(ecrans(e, J).utilise).toBe(20);
        e = a(e, new Date(2026, 11, 16, 18, 40, 55), { type: "ecran", date: J, quoi: "webnovel", minutes: 30 });
        expect(ecrans(e, J).utilise).toBe(20);
    });

    it("wakes the screens card at the end hour, never at midnight nor while the goal is open", () =>
    {
        const e = { ...journee(COMPLETE), reglages: { finLectureLibre: "22:30" } };
        expect(delaiFinLecture(e, J, new Date(2026, 11, 16, 22, 20))).toBe(10 * 60000);
        expect(delaiFinLecture(e, J, new Date(2026, 11, 16, 22, 31))).toBeNull();
        expect(delaiFinLecture(journee(COMPLETE), J, new Date(2026, 11, 16, 22, 20))).toBeNull();
        const ouvert = { ...journee(COMPLETE.slice(1)), reglages: { finLectureLibre: "22:30" } };
        expect(delaiFinLecture(ouvert, J, new Date(2026, 11, 16, 22, 20))).toBeNull();
    });

    it("opens the day before when it misses an essential, never a disruption day nor one before the state", () =>
    {
        const hier = "2026-12-15";
        const vide = etatVide("2026-12-01");
        expect(veilleAOuvrir(vide, J)).toBe(hier);
        expect(essentielsManquants(vide, hier)).toEqual(["pesée", "repas", "une tâche", "sport ou dehors"]);
        const complete = journee(COMPLETE.map((b) => { return { ...b, date: hier }; }).slice(0, 5));
        expect(essentielsManquants(complete, hier)).toEqual([]);
        expect(veilleAOuvrir(complete, J)).toBeNull();
        const malade: Etat = { ...vide, modes: [{ id: "m", mode: "malade", debut: hier, fin: hier,
                                                 planifie: false, maj: 1 }] };
        expect(veilleAOuvrir(malade, J)).toBeNull();
        expect(veilleAOuvrir(etatVide(J), J)).toBeNull();
    });
});
