// Saga challenges checked automatically from the journal when possible so a
// tick reflects logged entries. Manual ones (books, novels) stay on the honour system
import type { Activite, Defi, Entree, Etat, Jour } from "./types";
import { ajouterJours, joursDe, lundi, ouvre } from "./dates";

export interface Suivi { fait: boolean; progres: string }


export interface DefCatalogue 
{
    id: string;
    titre: string;
    suivi?: (etat: Etat, debut: Jour, fin: Jour) => Suivi;
}

function dans(d: Jour, debut: Jour, fin: Jour): boolean
{
    return d >= debut && d <= fin;
}


function seances(etat: Etat, debut: Jour, fin: Jour, a: Activite)
{
    return etat.entrees.filter((e) => { return e.type === "sport" && e.activite === a && dans(e.date, debut, fin); });
}

// Monday-to-Sunday weeks of the period, each cut to the days inside it
function semaines(debut: Jour, fin: Jour): Jour[][]
{
    const r: Jour[][] = [];
    for (let l = lundi(debut); l <= fin; l = ajouterJours(l, 7))
    {
        r.push(joursDe(l, ajouterJours(l, 6)).filter((d) => { return dans(d, debut, fin); }));
    }
    return r;
}


// Per week of the period, how many of `dates` fall in it, repeats included
function parSemaineDans(debut: Jour, fin: Jour, dates: Jour[], completes = false): number[]
{
    const r: number[] = [];
    for (const jours of semaines(debut, fin))
    {
        if (completes && jours.length < 7)
        {
            continue;
        }
        let n = 0;
        for (const d of dates)
        {
            if (jours.includes(d))
            {
                n++;
            }
        }
        r.push(n);
    }
    return r;
}

function datesDe(liste: { date: Jour }[]): Jour[]
{
    return liste.map((x) => { return x.date; });
}

function auMoins(n: number, cible: number, unite: string): Suivi
{
    return { fait: n >= cible, progres: `${Math.min(n, cible)}/${cible} ${unite}` };
}

export const CATALOGUE_DEFIS: DefCatalogue[] = [
    {
        id: "rando-3h", titre: "Une randonnée de 3 h ou plus",
        suivi: (e, d, f) =>
        {
            let max = 0;
            for (const s of seances(e, d, f, "randonnee"))
            {
                if (s.type === "sport")
                {
                    max = Math.max(max, s.minutes);
                }
            }
            const duree = `${Math.floor(max / 60)} h ${String(max % 60).padStart(2, "0")}`;
            return { fait: max >= 180, progres: max ? `plus longue : ${duree}` : "aucune encore" };
        },
    },
    {
        id: "salle-3", titre: "Trois séances de salle dans la même semaine",
        suivi: (e, d, f) =>
        {
            const best = Math.max(0, ...parSemaineDans(d, f, datesDe(seances(e, d, f, "salle"))));
            return auMoins(best, 3, "sur la meilleure semaine");
        },
    },
    {
        id: "pied-2", titre: "Trajet actif deux fois par semaine, 4 semaines",
        suivi: (e, d, f) => 
        {
            let ok = 0;
            for (const n of parSemaineDans(d, f, datesDe(seances(e, d, f, "trajet"))))
            {
                if (n >= 2)
                {
                    ok++;
                }
            }
            return auMoins(ok, 4, "semaines");
        },
    },
    {
        id: "pesees-7", titre: "Une semaine de pesées complète",  
        suivi: (e, d, f) =>
        {
            const best = Math.max(0, ...parSemaineDans(d, f, [...new Set(datesDe(e.pesees))], true));
            return auMoins(best, 7, "jours sur la meilleure semaine");
        },
    },
    {
        id: "natation", titre: "Une séance de natation",
        suivi: (e, d, f) => { return auMoins(seances(e, d, f, "natation").length, 1, "séance"); },
    },
    {
        id: "escalade", titre: "Une séance d'escalade",
        suivi: (e, d, f) => { return auMoins(seances(e, d, f, "escalade").length, 1, "séance"); },
    },
    {
        id: "heure-2", titre: "Arriver à l'heure 4 jours sur 5, deux semaines de suite",
        suivi: (e, d, f) =>
        {
            // A working day on time counts once, however many entries it hold
            const ponctuels = new Set<Jour>();
            for (const y of e.entrees)
            {
                if (y.type === "ponctuel" && ouvre(y.date))
                {
                    ponctuels.add(y.date);
                }
            }
            let suite = 0, best = 0;
            for (const n of parSemaineDans(d, f, [...ponctuels]))
            {
                suite = n >= 4 ? suite + 1 : 0;
                best = Math.max(best, suite);
            }
            return auMoins(best, 2, "semaines d'affilée");
        },
    },
    { id: "webnovel", titre: "Finir un webnovel déjà commencé" },
    { id: "livre", titre: "Lire un livre papier en entier" },
    { id: "admin", titre: "Clore un dossier administratif qui traîne" },
    { id: "article", titre: "Avancer d'une section l'article scientifique" },
];


// A challenge picked before the catalogue had ids is found back by its title
export function defCatalogue(d: Defi): DefCatalogue | undefined
{
    return CATALOGUE_DEFIS.find((c) => { return c.id === d.auto; })
        ?? CATALOGUE_DEFIS.find((c) => { return c.titre === d.titre; });
}


// A journal line the user may take back. A bonus never, a challenge checked from the journal
// neither : the next settlement would check it again at once
export function supprimable(ligne: Entree, etat: Etat): boolean
{
    if (ligne.type === "bonus")
    {
        return false;
    }
    if (ligne.type === "defi")
    {
        const d = etat.sagas.find((s) => { return s.numero === ligne.saga; })?.defis
            .find((x) => { return x.id === ligne.defi; });
        return !(d && defCatalogue(d)?.suivi);
    }
    return true;
}
