// State lifecycle : creation, reading a backup back, settings, modes of a day
import type { Domaine, Entree, Etat, Jour, Mode, PeriodeMode, ProjetCommun, Reglages, Repere,
             TypeRepere } from "./types";
import { ACTIVITES, BORNES_REGLAGES, BUDGET_DEFAUT, BUDGET_MAX, DIFFICULTES, MODE_RETRO_JOURS, MODES, NOTES_MAX,
        POIDS_MAX, POIDS_MIN, REGLAGES_VIDABLES, RECOMPENSES_DEFAUT, REGLAGES_DEFAUT, REPERE_MAX_JOURS, REPERES,
        TACHES } from "../config";
import { ajouterJours, ecartJours, versDate, versJour } from "./dates";

export function etatVide(creeLe: Jour): Etat
{
    return {
        version: 1,
        creeLe,
        entrees: [],
        pesees: [],
        mensurations: [],
        modes: [],
        projets: [],
        recompenses: RECOMPENSES_DEFAUT.map((r) => { return { ...r }; }),
        achats: [],
        sagas: [],
        budget: { ...BUDGET_DEFAUT, revisions: [] },
        succes: [],
        quetes: [],
        supprimes: [],
        reglages: {},
    };
}

// Written by a newer version : valid data this one can't read, never to be overwritten
export class SauvegardeFuture extends Error {}

type Brut = Record<string, unknown>;


function objet(x: unknown): x is Brut
{
    return typeof x === "object" && x !== null && !Array.isArray(x);
}

// Verify calendar validity by round-tripping through Date to reject impossible dates like Feb 31
// Limit to the 2000s because year 1000 makes 53 000 weeks to settle and 10000 sorts before 9999
export function estJour(x: unknown): x is Jour
{
    return typeof x === "string" && /^20\d{2}-\d{2}-\d{2}$/.test(x) && versJour(versDate(x)) === x;
}

// HH:MM with leading zeros because day lines are sorted chronologically as text
export function estHeure(x: unknown): x is string
{
    return typeof x === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
}

function fini(x: unknown, defaut = 0): number
{
    return typeof x === "number" && Number.isFinite(x) ? x : defaut;
}

function optionnel(x: unknown): number | undefined
{
    return typeof x === "number" && Number.isFinite(x) ? x : undefined;
}

// A body composition share, the form keeps it within 0-100 and so does the reading
function pourcent(x: unknown): number | undefined
{
    const v = optionnel(x);
    return v !== undefined && v >= 0 && v <= 100 ? v : undefined;
}


function texte(x: unknown): x is string
{
    return typeof x === "string";
}


// Each record of a list read through its own check, the unreadable ones dropped
function tableau<T>(x: unknown, lire: (y: Brut) => T | null): T[]
{
    const r: T[] = [];
    for (const y of Array.isArray(x) ? x : [])
    {
        const v = objet(y) ? lire(y) : null;
        if (v !== null)
        {
            r.push(v);
        }
    }
    return r;
}

const DOMAINES = new Set(["corps", "foyer", "esprit", "forge"]);

// Check own keys only because "toString" sits on the prototye
const DANS = (liste: object) => { return (v: unknown) => { return texte(v) && Object.hasOwn(liste, v); }; };
const NOMBRE = (v: unknown) => { return typeof v === "number" && Number.isFinite(v) && v >= 0; };
// A day holds 1440 minutes, the costliest treat of the catalogue costs 3
const MINUTES = (v: unknown) => { return NOMBRE(v) && (v as number) <= 1440; };
const COUT = (v: unknown) => { return NOMBRE(v) && (v as number) <= 10; };

// The fields each kind of line needs to be shown and counted : a chore without its quoi would
// crash the day screen, a treat without its cost turns the budget into NaN. Unknown kinds go
const CHAMPS: Record<string, Record<string, (v: unknown) => boolean>> = {
    pesee: {}, joker: {}, pomodoro: {}, ponctuel: {}, yeux: {},
    sport: { activite: DANS(ACTIVITES), minutes: MINUTES, difficulte: DANS(DIFFICULTES) },
    tache: { quoi: DANS(TACHES), minutes: MINUTES },
    repas: { niveau: DANS({ oui: 1, plutot: 1, non: 1 }) },
    plaisir: { plaisir: texte, cout: COUT },
    cafe: { sorte: DANS({ expresso: 1, cappuccino: 1 }) },
    ecran: { quoi: DANS({ webnovel: 1, jeu: 1 }), minutes: MINUTES },
    dehors: { minutes: MINUTES },
    etape: { projet: texte, etape: texte },
    projet_clos: { projet: texte },
    defi: { saga: NOMBRE, defi: texte },
    bonus: { cle: texte, raison: texte },
};

function champsDuType(x: Brut): boolean
{
    // Own keys only, like DANS, since "toString" would find a function on the prototype
    if (!texte(x.type) || !Object.hasOwn(CHAMPS, x.type))
    {
        return false;
    }
    const attendus = CHAMPS[x.type];
    return Object.entries(attendus).every(([k, ok]) => { return ok(x[k]); });
}


// A journal line need an id, a type and a day. Its points, gold and minutes become finite
// numbers : an xp of 1e400 reads as Infinity and would poison every total
function entreeLue(x: Brut): Entree | null
{
    if (!texte(x.id) || !texte(x.type) || !estJour(x.date) || !champsDuType(x))
    {
        return null;
    }
    // The richest real line is worth 120 XP : beyond 1000 it's a damaged one
    // Gold follows the same cap : at best 1 cent per XP, 1000 cents on one line
    // The shared fields and those of its type, nothing else : a key added by hand to a backup
    // would otherwise ride along to the private repository at every sync
    const e: Brut = { id: x.id, type: x.type, date: x.date, heure: estHeure(x.heure) ? x.heure : "00:00",
                      xp: Math.min(1000, Math.max(0, fini(x.xp))), or: Math.min(1000, Math.max(0, fini(x.or))),
                      // The richest line earns 20 screen minutes
                      gainEcran: Math.min(60, Math.max(0, fini(x.gainEcran))),
                      domaine: DOMAINES.has(x.domaine as string) ? x.domaine : "corps" as Domaine,
                      ...(texte(x.note) ? { note: x.note } : {}),
                      ...(x.type === "repas" && optionnel(x.saisie) !== undefined ? { saisie: horodatage(x.saisie) } : {}) };
    for (const k of Object.keys(CHAMPS[x.type as string]))
    {
        e[k] = k === "minutes" || k === "cout" ? Math.max(0, fini(x[k])) : x[k];
    }
    return e as unknown as Entree;
}


export function reglageValide<K extends keyof Reglages>(k: K, v: unknown): v is Reglages[K]
{
    if (!Object.hasOwn(BORNES_REGLAGES, k))
    {
        return false;
    }
    const b = BORNES_REGLAGES[k];
    if (v === null)
    {
        return REGLAGES_VIDABLES.has(k);
    }
    if (b === "date")
    {
        return estJour(v);
    }
    if (b === "accord")
    {
        return v === "f" || v === "m";
    }
    if (b === "heure")
    {
        return estHeure(v);
    }
    return typeof v === "number" && Number.isFinite(v) && v >= b[0] && v <= b[1];
}

function reglagesLus(x: unknown): Partial<Reglages>
{
    const r: Partial<Reglages> = {};
    if (objet(x))
    {
        for (const k of Object.keys(BORNES_REGLAGES) as (keyof Reglages)[])
        {
            if (k in x && reglageValide(k, x[k]))
            {
                (r as Brut)[k] = x[k];
            }
        }
    }
    return r;
}


// Latest edit time of a shared project, the year 2100. A later one is a damaged file and loses
// to any real edit
export const MAJ_MAX = 4102444800000;

function horodatage(x: unknown): number
{
    const t = Math.round(fini(x));
    return t >= 0 && t <= MAJ_MAX ? t : 0;
}


// Written by several people's devices. Only letters and digits in an id, it names the synced file
// depot : where the file was read. Without it each project names its own, as stored on the device
export function communsLus(x: unknown, depot?: string): ProjetCommun[]
{
    const idSur = (v: unknown): v is string => { return texte(v) && /^[a-z0-9]{1,40}$/.test(v); };
    return tableau(x, (p) =>
    {
        const etapes = tableau(p.etapes, (s) =>
        {
            const coches = tableau(s.coches, (c) =>
            {
                return texte(c.profil) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(c.profil) ? { profil: c.profil,
                    ...(estJour(c.faite) ? { faite: c.faite } : {}), maj: horodatage(c.maj) } : null;
            });
            return idSur(s.id) && texte(s.titre) ? { id: s.id, titre: s.titre, maj: horodatage(s.maj), coches,
                ...(s.retiree === true ? { retiree: true as const } : {}) } : null;
        });
        const c = objet(p.cloture) ? p.cloture : null;
        const de = depot ?? p.depot;
        return texte(de) && idSur(p.id) && texte(p.titre) ? { depot: de, id: p.id, titre: p.titre,
            domaine: p.domaine === "esprit" ? "esprit" as const : "forge" as const, maj: horodatage(p.maj), etapes,
            ...(c ? { cloture: { ...(estJour(c.jour) ? { jour: c.jour } : {}), maj: horodatage(c.maj) } } : {}),
            ...(p.retire === true ? { retire: true as const } : {}) } : null;
    });
}


// FIXME : a record dropped here is never counted back to the user, a damaged backup
// loses lines without a word. Say how many, once a real case shows up

// A JSON document read back as a state. What isn't a Saga state is refused, every record
// is checked, and a field an older version didn't write yet takes its default
export function etatDepuis(json: string, aujour: Jour, stockageLocal = false): Etat
{
    const lu: unknown = JSON.parse(json);
    if (!objet(lu) || lu.version !== 1 || !Array.isArray(lu.entrees))
    {
        if (objet(lu) && typeof lu.version === "number" && lu.version > 1)
        {
            throw new SauvegardeFuture("sauvegarde d'une version plus récente de Saga, mets l'appli à jour");
        }
        throw new Error("ce n'est pas une sauvegarde Saga (version ou journal absent)");
    }
    const vide = etatVide(estJour(lu.creeLe) ? lu.creeLe : aujour);
    const budgetLu = objet(lu.budget) ? lu.budget : {};
    // Clamp budget to BUDGET_MAX because a corrupt value like 1e300 would allocate huge dot arrays
    const borne = (v: unknown, d: number) => { return Math.min(BUDGET_MAX, Math.max(0, Math.round(fini(v, d)))); };
    const plancher = borne(budgetLu.plancher, BUDGET_DEFAUT.plancher);
    const relu: Etat = {
        ...vide,
        entrees: tableau(lu.entrees, entreeLue),
        pesees: tableau(lu.pesees, (p) =>
        {
            const poids = fini(p.poids);
            return estJour(p.date) && poids >= POIDS_MIN && poids <= POIDS_MAX ? { date: p.date, poids,
                fat: pourcent(p.fat),
                eau: pourcent(p.eau), muscles: pourcent(p.muscles), os: pourcent(p.os), maj: fini(p.maj),
                ...(texte(p.exporteeVers) ? { exporteeVers: p.exporteeVers } : {}) } : null;
        }),
        peseesRetirees: tableau(lu.peseesRetirees, (r) =>
        {
            return estJour(r.date) ? { date: r.date, maj: fini(r.maj), horsCsv: r.horsCsv === true,
                ...(optionnel(r.visee) !== undefined ? { visee: optionnel(r.visee) } : {}) } : null;
        }),
        mensurations: tableau(lu.mensurations, (m) =>
        {
            return estJour(m.date) ? { date: m.date, taille: optionnel(m.taille), hanches: optionnel(m.hanches),
                cuisse: optionnel(m.cuisse), bras: optionnel(m.bras), poitrine: optionnel(m.poitrine),
                maj: fini(m.maj) } : null;
        }),
        modes: tableau(lu.modes, (m) =>
        {
            // Field by field : a label that isn't text would reach the screen, an end before the start
            // is an empty period
            const ok = texte(m.id) && estJour(m.debut) && estJour(m.fin) && m.fin >= m.debut && texte(m.mode)
                && Object.hasOwn(MODES, m.mode);
            return ok ? { id: m.id, mode: m.mode as Mode, debut: m.debut, fin: m.fin, planifie: m.planifie === true,
                          ...(texte(m.libelle) ? { libelle: m.libelle } : {}),
                          ...(optionnel(m.maj) !== undefined ? { maj: optionnel(m.maj) } : {}) } as PeriodeMode : null;
        }),
        projets: tableau(lu.projets, (p) =>
        {
            const etapes = tableau(p.etapes, (s) =>
            {
                // maj travells too : the merge of 2 devices decide each step by it
                return texte(s.id) && texte(s.titre) ? { id: s.id, titre: s.titre,
                    ...(estJour(s.faite) ? { faite: s.faite } : {}),
                    ...(optionnel(s.maj) !== undefined ? { maj: optionnel(s.maj) } : {}) } : null;
            });
            return texte(p.id) && texte(p.titre) ? { id: p.id, titre: p.titre,
                domaine: p.domaine === "esprit" ? "esprit" as const : "forge" as const, etapes,
                ...(estJour(p.clos) ? { clos: p.clos } : {}), maj: optionnel(p.maj) } : null;
        }),
        recompenses: Array.isArray(lu.recompenses) ? tableau(lu.recompenses, (r) =>
        {
            return texte(r.id) && texte(r.titre) ? { id: r.id, titre: r.titre, prix: Math.max(0, fini(r.prix)),
                monetaire: r.monetaire === true } : null;
        }) : vide.recompenses,
        achats: tableau(lu.achats, (a) =>
        {
            return texte(a.id) && estJour(a.date) && texte(a.titre) ? { id: a.id, date: a.date,
                recompense: texte(a.recompense) ? a.recompense : "", titre: a.titre,
                prix: Math.max(0, fini(a.prix)) } : null;
        }),
        sagas: tableau(lu.sagas, (s) =>
        {
            const defis = tableau(s.defis, (d) =>   
            {
                return texte(d.id) && texte(d.titre) ? { id: d.id, titre: d.titre,
                    ...(texte(d.auto) ? { auto: d.auto } : {}) } : null;
            });
            return Number.isInteger(s.numero) && (s.numero as number) >= 1 ? { numero: s.numero as number,
                defis } : null;
        }),
        budget: {
            plancher,
            plafond: Math.max(plancher, borne(budgetLu.plafond, BUDGET_DEFAUT.plafond)),
            revisions: tableau(budgetLu.revisions, (r) =>
            {
                return estJour(r.date) ? { date: r.date, plancher: borne(r.plancher, plancher),
                    plafond: borne(r.plafond, BUDGET_DEFAUT.plafond), raison: texte(r.raison) ? r.raison : "" } : null;
            }),
            maj: optionnel(budgetLu.maj),
        },
        succes: tableau(lu.succes, (s) => { return texte(s.id) && estJour(s.date) ? { id: s.id,
            date: s.date } : null; }),
        quetes: tableau(lu.quetes, (q) =>
        {
            return texte(q.id) && estJour(q.debut) && estJour(q.fin) ? { id: q.id, debut: q.debut, fin: q.fin,
                raison: texte(q.raison) ? q.raison : "" } : null;
        }),
        supprimes: (Array.isArray(lu.supprimes) ? lu.supprimes : []).filter(texte),  
        reglages: reglagesLus(lu.reglages),
        reglagesMaj: optionnel(lu.reglagesMaj),
        ...(texte(lu.profil) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(lu.profil) ? { profil: lu.profil } : {}),
        plaisirs: tableau(lu.plaisirs, (p) =>
        {
            return texte(p.id) && texte(p.libelle) ? { id: p.id, libelle: p.libelle,
                cout: Math.max(0, fini(p.cout)) } : null;
        }),
        reperes: tableau(lu.reperes, (r) =>
        {
            const ok = texte(r.id) && texte(r.type) && Object.hasOwn(REPERES, r.type) && repereValide(r.debut, r.fin);
            return ok ? { id: r.id as string, debut: r.debut as Jour, fin: r.fin as Jour, type: r.type as TypeRepere,
                          ...(texte(r.libelle) ? { libelle: r.libelle } : {}), maj: fini(r.maj) } : null;
        }),
        ...(objet(lu.notes) && texte(lu.notes.texte)
            ? { notes: { texte: lu.notes.texte.slice(0, NOTES_MAX), maj: fini(lu.notes.maj) } } : {}),
    };
    if (Array.isArray(lu.communs))
    {
        relu.communs = communsLus(lu.communs);
    }
    // Read sync settings from local storage only, ignoring any token or
    // repository in an imported file that would redirect weigh-ins there
    if (stockageLocal && objet(lu.sync) && texte(lu.sync.jeton) && texte(lu.sync.depot))
    {
        // Field by field : a damaged entry gives a sync that fails cleanly, never an odd shape
        const s = lu.sync;
        relu.sync = {
            jeton: s.jeton as string, depot: s.depot as string,
            branche: texte(s.branche) && s.branche ? s.branche : "main",
            cheminEtat: texte(s.cheminEtat) ? s.cheminEtat : "",
            cheminCsv: texte(s.cheminCsv) ? s.cheminCsv : "",
            ...(optionnel(s.derniere) !== undefined ? { derniere: optionnel(s.derniere) } : {}),
            ...(typeof s.auto === "boolean" ? { auto: s.auto } : {}),
            ...(texte(s.profil) && /^[a-z0-9][a-z0-9-]{0,39}$/.test(s.profil) ? { profil: s.profil } : {}),
        };
    }
    return relu;
}


export function reglages(etat: Etat): Reglages
{
    return { ...REGLAGES_DEFAUT, ...etat.reglages };
}

export function nouvelId(): string
{
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// The disruption covering a day, the most recently created one wins
export function periodeDu(etat: Etat, j: Jour): PeriodeMode | undefined
{
    // The edit time then the id decide, never the array order. Every device picks the same one
    let derniere: PeriodeMode | undefined;
    const rang = (m: PeriodeMode) => { return String(m.maj ?? 0).padStart(15, "0") + m.id; };
    for (const m of etat.modes)
    {
        if (m.debut <= j && j <= m.fin && (!derniere || rang(m) > rang(derniere)))
        {
            derniere = m;
        }
    }
    return derniere;
}


export function modeDu(etat: Etat, j: Jour): Mode
{
    return periodeDu(etat, j)?.mode ?? "normal";
}

export function jourNormal(etat: Etat, j: Jour): boolean
{
    return modeDu(etat, j) === "normal";
}


// Earliest start a mode declared today may take
export function debutDeclarable(aujour: Jour): Jour
{
    return ajouterJours(aujour, -MODE_RETRO_JOURS);
}

export function periodeDeclarable(debut: unknown, fin: unknown, aujour: Jour): boolean
{
    return estJour(debut) && estJour(fin) && debut <= fin && debut >= debutDeclarable(aujour);
}


// A new disruption, planned when it starts after today. The bounds are checked here and not only by
// the form, a tap left pending while the start date moves would slip past it
export function declarerMode(etat: Etat, p: { mode: Mode; debut: Jour; fin: Jour; libelle?: string }, aujour: Jour,
    maintenant: number): Etat
{
    if (p.mode === "normal" || !periodeDeclarable(p.debut, p.fin, aujour))
    {
        throw new Error(`Période refusée : un mode commence au plus tôt le ${debutDeclarable(aujour)} et finit après `
                      + "son début. Corrige les dates.");
    }
    const libelle = p.libelle?.trim();
    const periode: PeriodeMode = { id: nouvelId(), mode: p.mode, debut: p.debut, fin: p.fin, planifie: p.debut > aujour,
                                   ...(libelle ? { libelle } : {}), maj: maintenant };
    return { ...etat, modes: [...etat.modes, periode] };
}


export function repereValide(debut: unknown, fin: unknown): boolean
{
    return estJour(debut) && estJour(fin) && debut <= fin && ecartJours(debut, fin) < REPERE_MAX_JOURS;
}


// Markers touching the window, for the chart. A marker never feeds a computation
export function reperesEntre(etat: Etat, debut: Jour, fin: Jour): Repere[]
{
    const r = (etat.reperes ?? []).filter((x) => { return x.fin >= debut && x.debut <= fin; });
    return r.sort((a, b) => { return a.debut.localeCompare(b.debut) || a.id.localeCompare(b.id); });
}
