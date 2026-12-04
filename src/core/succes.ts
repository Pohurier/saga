// Achievements earned once and kept forever, rewarding consistency and
// comebacks (B2, C9)
import type { Etat, Jour, TacheJour } from "./types";
import { accorde, niveau, series, xpTotal } from "./bilan";
import { PREFIXE_COMMUN } from "./communs";
import { minutesTache } from "./regles";
import { XP, type Accorde } from "../config";

// titre : one word, or both genders the profile's accord picks from
export interface DefSucces { id: string; titre: string | Accorde; detail: string; test: (e: Etat, j: Jour) => boolean }

export function titreSucces(e: Etat, s: DefSucces): string
{
    return typeof s.titre === "string" ? s.titre : accorde(e, s.titre);
}


type Entree = Etat["entrees"][number];

function n(e: Etat, f: (x: Entree) => boolean): number
{
    return e.entrees.filter(f).length;
}

function nType(e: Etat, type: Entree["type"]): number
{
    return n(e, (x) => { return x.type === type; });
}

// Distinct days a household task reached its threshold, not the number of entries
function joursTache(e: Etat, quoi: TacheJour): number
{
    const jours = new Set<string>();
    for (const x of e.entrees)
    {
        if (x.type === "tache" && x.quoi === quoi)
        {
            jours.add(x.date);
        }
    }
    let n = 0;
    for (const j of jours)
    {
        if (minutesTache(e, j, quoi) >= XP.tacheSeuilMin)
        {
            n++;
        }
    }
    return n;
}


function quetes(e: Etat): number
{
    return n(e, (x) => { return x.type === "bonus" && x.cle.startsWith("quete:"); });
}


// Every challenge of the saga has its "defi" entry
function sagaComplete(e: Etat, numero: number, defis: { id: string }[]): boolean
{
    for (const d of defis)
    {
        const fait = e.entrees.some((x) => { return x.type === "defi" && x.saga === numero && x.defi === d.id; });
        if (!fait)
        {
            return false;
        }
    }
    return true;
}


function minutesSport(e: Etat, a?: string): number
{
    let total = 0;
    for (const x of e.entrees)
    {
        if (x.type === "sport" && (!a || x.activite === a))
        {
            total += x.minutes;
        }
    }
    return total;
}

export const SUCCES: DefSucces[] = [
    { id: "premier-pas", titre: "Premier pas", detail: "Noter un premier geste",
      test: (e) => { return e.entrees.length - nType(e, "bonus") >= 1; } },
    { id: "balance-7", titre: "OEil sur la balance", detail: "7 pesées",
      test: (e) => { return nType(e, "pesee") >= 7; } },
    { id: "balance-60", titre: { f: "Chroniqueuse", m: "Chroniqueur" }, detail: "60 pesées",
      test: (e) => { return nType(e, "pesee") >= 60; } },
    { id: "metre", titre: "Le mètre ruban", detail: "Prendre ses mensurations 4 fois",
      test: (e) => { return e.mensurations.length >= 4; } },
    { id: "sport-10h", titre: "Dix heures de mouvement", detail: "600 min de sport au total",
      test: (e) => { return minutesSport(e) >= 600; } },
    { id: "sport-50h", titre: "Endurance de saga", detail: "3 000 min de sport au total",
      test: (e) => { return minutesSport(e) >= 3000; } },
    { id: "rando-3h", titre: "Longue marche", detail: "Une randonnée de 3 h ou plus",
      test: (e) =>
      {
          return e.entrees.some((x) => { return x.type === "sport" && x.activite === "randonnee" && x.minutes >= 180; });
      } },
    { id: "eau", titre: { f: "Fille des vagues", m: "Fils des vagues" }, detail: "5 séances de natation",
      test: (e) => { return n(e, (x) => { return x.type === "sport" && x.activite === "natation"; }) >= 5; } },
    { id: "paroi", titre: "Prise sur la paroi", detail: "Une séance d'escalade",
      test: (e) => { return n(e, (x) => { return x.type === "sport" && x.activite === "escalade"; }) >= 1; } },
    { id: "foyer-20", titre: { f: "Gardienne du foyer", m: "Gardien du foyer" }, detail: "20 jours de ménage validés",
      test: (e) => { return joursTache(e, "menage") >= 20; } },
    { id: "admin-20", titre: "Scribe", detail: "20 jours d'administratif validés",
      test: (e) => { return joursTache(e, "admin") >= 20; } },
    { id: "pomodoro-100", titre: "Cent coups de marteau", detail: "100 pomodoros",
      test: (e) => { return nType(e, "pomodoro") >= 100; } },
    { id: "projet", titre: "OEuvre achevée", detail: "Clore un projet",
      test: (e) =>
      {
          return e.projets.some((p) => { return p.clos; })
              || n(e, (x) => { return x.type === "bonus" && x.cle.startsWith(PREFIXE_COMMUN); }) > 0;
      } },
    { id: "retour", titre: "Toujours revenir", detail: "Accomplir une quête de retour",
      test: (e) => { return quetes(e) >= 1; } },
    { id: "retour-5", titre: "Phénix", detail: "Accomplir 5 quêtes de retour",
      test: (e) => { return quetes(e) >= 5; } },
    { id: "prevoyante", titre: { f: "Prévoyante", m: "Prévoyant" }, detail: "Préparer une perturbation à l'avance",
      test: (e, j) => { return e.modes.some((m) => { return m.planifie && m.debut <= j; }); } },
    { id: "bande-4", titre: "Le bon rythme", detail: "4 semaines dans la bande 0,5-1 kg/sem", 
      test: (e) =>
      {
          return n(e, (x) => { return x.type === "bonus" && x.cle.startsWith("tendance:") && x.xp >= 40; }) >= 4;
      } },
    { id: "serie-4", titre: "Quatre semaines tenues", detail: "Une série de 4 semaines sur une habitude",
      test: (e, j) => { return series(e, j).some((s) => { return s.semaines >= 4; }); } },
    { id: "joker-sage", titre: "Plaisir assumé", detail: "Utiliser son joker sans culpabiliser",
      test: (e) => { return nType(e, "joker") >= 1; } },
    { id: "yeux-50", titre: "Regard au loin", detail: "50 pauses 20-20-20",
      test: (e) => { return nType(e, "yeux") >= 50; } },
    { id: "niveau-5", titre: "Skald", detail: "Atteindre le niveau 5",
      test: (e) => { return niveau(xpTotal(e)).niveau >= 5; } },
    { id: "niveau-15", titre: { f: "Valkyrie", m: "Berserker" }, detail: "Atteindre le niveau 15",
      test: (e) => { return niveau(xpTotal(e)).niveau >= 15; } },
    { id: "defis-3", titre: "Saga accomplie", detail: "Réussir les trois défis d'une saga",
      test: (e) => { return e.sagas.some((s) => { return s.defis.length >= 3 && sagaComplete(e, s.numero,
          s.defis); }); } },
];
