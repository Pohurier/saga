// Projects shared by the profiles of one private repository : edits, merge and personnal points
import type { Coche, Entree, EtapeCommune, Etat, Jour, Projet, ProjetCommun, SyncGithub } from "./types";
import { XP } from "../config";
import { canon } from "./canon";
import { MAJ_MAX, nouvelId } from "./etat";
import { enregistrer, finaliser } from "./regles";

// Key of the closing reward, before the project id. A bonus, no gesture of this profile
export const PREFIXE_COMMUN = "commun:";


export function profilDe(etat: Etat): string | undefined
{
    return etat.sync?.profil ?? etat.profil;
}


// GitHub takes a repository name in any case
export function depotCommuns(s: SyncGithub): string
{
    return `${s.depot.toLowerCase()}#${s.branche}`;
}

// Only the repository in use, the others wait for its return. Ids of personal projects left out
// (a file made by hand)
function actifs(etat: Etat): ProjetCommun[]
{
    const ici = etat.sync && depotCommuns(etat.sync);
    const persos = new Set(etat.projets.map((p) => { return p.id; }));
    return (etat.communs ?? []).filter((p) => { return p.depot === ici && !persos.has(p.id); });
}

export function communsVisibles(etat: Etat): ProjetCommun[]
{
    return actifs(etat).filter((p) => { return !p.retire; });
}

export function etapesVisibles(p: ProjetCommun): EtapeCommune[] 
{
    return p.etapes.filter((e) => { return !e.retiree; });
}

export function auteurs(e: EtapeCommune): string[]
{
    return e.coches.filter((c) => { return c.faite; }).map((c) => { return c.profil; });
}

export function etapeFaite(e: EtapeCommune): boolean
{
    return auteurs(e).length > 0;
}


// A step added offline by someone else suspends the closing until it's done
export function closLe(p: ProjetCommun): Jour | null
{
    const etapes = etapesVisibles(p);
    return p.cloture?.jour && etapes.length && etapes.every(etapeFaite) ? p.cloture.jour : null;
}

// Removed steps included, the work was done
function aParticipe(p: ProjetCommun, qui: string): boolean
{
    return p.etapes.some((e) => { return auteurs(e).includes(qui); });
} 


// Merges, same result in any order and any number of times
// XXX : a removed project keeps its file and it's copy on each phone for good. When can they go ?

function recent<T extends { maj: number }>(x: T, y: T): T
{
    return x.maj !== y.maj ? (x.maj > y.maj ? x : y) : canon(x, y);
}

function union<T>(a: T[], b: T[], nom: (x: T) => string, joindre: (x: T, y: T) => T): T[]
{
    const m = new Map<string, T>();
    for (const x of [...a, ...b])
    {
        // Alone on one side, joined with itself to sort what it holds
        m.set(nom(x), joindre(m.get(nom(x)) ?? x, x));
    }
    return [...m.entries()].sort(([x], [y]) => { return x < y ? -1 : 1; }).map(([, x]) => { return x; });
}


function fusionEtape(x: EtapeCommune, y: EtapeCommune): EtapeCommune
{
    const tete = recent({ titre: x.titre, maj: x.maj }, { titre: y.titre, maj: y.maj });
    return { id: x.id, ...tete,
             coches: union(x.coches, y.coches, (c) => { return c.profil; }, recent),
             ...(x.retiree || y.retiree ? { retiree: true } : {}) };
}

function fusionCommun(x: ProjetCommun, y: ProjetCommun): ProjetCommun
{
    const tete = recent({ titre: x.titre, domaine: x.domaine, maj: x.maj },
                        { titre: y.titre, domaine: y.domaine, maj: y.maj });
    const cloture = x.cloture && y.cloture ? recent(x.cloture, y.cloture) : x.cloture ?? y.cloture;
    return { depot: x.depot, id: x.id, ...tete,
             etapes: union(x.etapes, y.etapes, (e) => { return e.id; }, fusionEtape),
             ...(cloture ? { cloture } : {}),
             ...(x.retire || y.retire ? { retire: true } : {}) };
}


export function fusionCommuns(a: ProjetCommun[], b: ProjetCommun[]): ProjetCommun[]
{
    return union(a, b, (p) => { return `${p.id} ${p.depot}`; }, fusionCommun);
}


// Later than the value replaced, even one from a phone running ahead
function apres(maintenant: number, vu = 0): number
{
    return Math.min(MAJ_MAX, Math.max(maintenant, vu + 1));
}

function surCommun(etat: Etat, id: string, f: (p: ProjetCommun) => ProjetCommun): Etat
{
    const cible = actifs(etat).find((p) => { return p.id === id; });
    return cible ? { ...etat, communs: etat.communs!.map((p) => { return p === cible ? f(p) : p; }) } : etat;
}


function surEtape(etat: Etat, projet: string, id: string, f: (e: EtapeCommune) => EtapeCommune): Etat
{
    return surCommun(etat, projet, (p) => 
    {
        return { ...p, etapes: p.etapes.map((e) => { return e.id === id ? f(e) : e; }) };
    });
}


export function creerCommun(etat: Etat, titre: string, domaine: Projet["domaine"], maintenant: number): Etat
{
    if (!profilDe(etat) || !etat.sync?.depot)
    {
        throw new Error("Aucun profil réglé : choisis-en un dans les réglages de synchro pour partager un projet.");
    }
    const neuf: ProjetCommun = { depot: depotCommuns(etat.sync), id: nouvelId(), titre, domaine, maj: maintenant,
                                etapes: [] };
    return { ...etat, communs: [...(etat.communs ?? []), neuf] };
}

export function renommerCommun(etat: Etat, projet: string, titre: string, maintenant: number): Etat
{
    return surCommun(etat, projet, (p) => { return { ...p, titre, maj: apres(maintenant, p.maj) }; });
}


// Points already earned stay
export function retirerCommun(etat: Etat, projet: string): Etat
{
    return surCommun(etat, projet, (p) => { return { ...p, retire: true }; });
}


export function ajouterEtape(etat: Etat, projet: string, titre: string, maintenant: number): Etat
{
    return surCommun(etat, projet, (p) =>
    {
        const neuve: EtapeCommune = { id: nouvelId(), titre, maj: maintenant, coches: [] };
        return closLe(p) ? p : { ...p, etapes: [...p.etapes, neuve] };
    });
}

export function renommerEtape(etat: Etat, projet: string, etape: string, titre: string, maintenant: number): Etat
{
    return surEtape(etat, projet, etape, (e) => { return { ...e, titre, maj: apres(maintenant, e.maj) }; });
}

export function retirerEtape(etat: Etat, projet: string, etape: string): Etat
{
    return surEtape(etat, projet, etape, (e) => { return { ...e, retiree: true }; });
}


function poserCoche(e: EtapeCommune, qui: string, maintenant: number, faite?: Jour): EtapeCommune
{
    const avant = e.coches.find((c) => { return c.profil === qui; });
    const coche: Coche = { profil: qui, ...(faite ? { faite } : {}), maj: apres(maintenant, avant?.maj) };
    const autres = e.coches.filter((c) => { return c.profil !== qui; });
    return { ...e, coches: [...autres, coche].sort((x, y) => { return x.profil < y.profil ? -1 : 1; }) };
}


// The tick and it's points land together, or the settlement would write a line of its own in between
export function cocher(etat: Etat, projet: string, etape: string, jour: Jour, maintenant: number,
    hasard: () => number = Math.random): { etat: Etat; messages: string[] }
{
    const qui = profilDe(etat);
    const p = communsVisibles(etat).find((x) => { return x.id === projet; });
    const e = p && etapesVisibles(p).find((x) => { return x.id === etape; });
    if (!qui || !p || !e || closLe(p) || auteurs(e).includes(qui))
    {
        return { etat, messages: [] };
    }
    const r = enregistrer(etat, { type: "etape", date: jour, projet, etape, domaine: p.domaine }, hasard);
    const suite = surEtape(etat, projet, etape, (x) => { return poserCoche(x, qui, maintenant, jour); });
    return { etat: { ...suite, entrees: [...suite.entrees, ...r.entrees] },
             messages: [`+${r.entrees[0].xp} XP`, ...r.messages] };
}


// Points taken back by the next settlement. Projects not in use too, a deleted line would come back
export function decocher(etat: Etat, projet: string, etape: string, maintenant: number): Etat
{
    const qui = profilDe(etat);
    if (!qui || !etat.communs || etat.projets.some((p) => { return p.id === projet; }))
    {
        return etat;
    }
    const sans = (e: EtapeCommune) => { return e.id === etape ? poserCoche(e, qui, maintenant) : e; };
    return { ...etat, communs: etat.communs.map((p) =>
    {
        return p.id === projet ? { ...p, etapes: p.etapes.map(sans) } : p;
    }) };
}


export function cloreCommun(etat: Etat, projet: string, jour: Jour, maintenant: number): Etat
{
    return surCommun(etat, projet, (p) =>
    {
        const close = { ...p, cloture: { jour, maj: apres(maintenant, p.cloture?.maj) } };
        return !closLe(p) && closLe(close) ? close : p;
    });
}

export function rouvrirCommun(etat: Etat, projet: string, maintenant: number): Etat
{
    return surCommun(etat, projet, (p) =>
    {
        return p.cloture?.jour ? { ...p, cloture: { maj: apres(maintenant, p.cloture.maj) } } : p;
    });
}


function sansLignes(etat: Etat, lignes: Entree[]): Etat
{
    const morts = new Set(lignes.map((e) => { return e.id; }));
    return { ...etat, entrees: etat.entrees.filter((e) => { return !morts.has(e.id); }),
             supprimes: [...etat.supprimes, ...morts] };
}

// This profile's journal, in line with its own ticks and everyone's closings
// Profile and project files arrive in any order
export function reglerCommuns(depart: Etat, aujour: Jour): { etat: Etat; messages: string[] }
{
    const qui = profilDe(depart);
    const messages: string[] = [];
    let etat = depart;
    for (const p of qui ? actifs(depart) : [])
    {
        for (const e of p.etapes)
        {
            const coche = e.coches.find((c) => { return c.profil === qui; });
            const lignes = etat.entrees.filter((x) =>
            {
                return x.type === "etape" && x.projet === p.id && x.etape === e.id;
            });
            // Lines of an earlier tick, on another day
            const perimees = coche?.faite ? lignes.filter((x) => { return x.date !== coche.faite; }) : [];
            if (perimees.length)
            {
                etat = sansLignes(etat, perimees);
            }
            if (coche?.faite && perimees.length === lignes.length)
            {
                const ligne = finaliser(etat, { type: "etape", date: coche.faite, projet: p.id, etape: e.id,
                                                domaine: p.domaine });
                etat = { ...etat, entrees: [...etat.entrees, ligne] };
            }
            else if (coche && !coche.faite && lignes.length)
            {
                etat = sansLignes(etat, lignes);
            }
        }
        const cle = PREFIXE_COMMUN + p.id;
        const primes = etat.entrees.filter((x) => { return x.type === "bonus" && x.cle === cle; });
        const clos = closLe(p);
        const due = clos !== null && aParticipe(p, qui!);
        if (due && !primes.length)
        {
            // Another phone may already be on tomorrow's date
            const prime = finaliser(etat, { type: "bonus", date: clos < aujour ? clos : aujour, cle,
                                            raison: `Projet commun clos : ${p.titre}`, domaine: p.domaine },
                                    XP.projetClos);
            etat = { ...etat, entrees: [...etat.entrees, prime] };
            messages.push(`Projet commun clos : ${p.titre} (+${prime.xp} XP)`);
        }
        else if (!due && primes.length && !p.retire)
        {
            etat = sansLignes(etat, primes);
            messages.push(`Prime de clôture reprise : ${p.titre}`);
        }
    }
    return { etat, messages };
}
