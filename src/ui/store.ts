// Single in-memory store backed by localStorage. Every mutation goes through
// mutr(), which settles time-based bonuses and persists the result
import { useAbonnement } from "./abonnement";
import type { Etat, Jour, Mensuration, Pesee } from "../core/types";
import { etatDepuis, etatVide, fusionner, nouvelId } from "../core/etat";
import { synchroniser } from "../core/sync";
import { aujourdhui, lundi } from "../core/dates";
import { enregistrer, type Brouillon } from "../core/regles";
import { regler } from "../core/reglement";
import { finaliser } from "../core/regles";
import { XP } from "../config";

const CLE = "saga-etat-v1";

function charger(): Etat
{
    try
    {
        const brut = localStorage.getItem(CLE);
        if (brut)
        {
            return etatDepuis(brut, aujourdhui());
        }
    }
    catch { /* corrupted storage falls back to a fresh state */ }
    return etatVide(aujourdhui());
}


let etat: Etat = charger();
const abonnes = new Set<() => void>();
let toasts: { id: string; texte: string }[] = [];
const abonnesToast = new Set<() => void>();

function prevenir(liste: Set<() => void>)
{
    for (const f of liste)
    {
        f();
    }
}

function persister()
{
    localStorage.setItem(CLE, JSON.stringify(etat));
    prevenir(abonnes);
}

export function toast(texte: string)
{
    const id = nouvelId();
    toasts = [...toasts, { id, texte }].slice(-3);
    prevenir(abonnesToast);
    setTimeout(() =>
    {
        toasts = toasts.filter((t) => { return t.id !== id; });
        prevenir(abonnesToast);
    }, 4200);
}

export function muter(f: (e: Etat) => Etat, messages: string[] = [])
{
    const avant = etat;
    const r = regler(f(etat), aujourdhui());
    etat = r.etat;
    persister();
    [...messages, ...r.messages].forEach(toast);
    if (etat !== avant)
    {
        planifierSynchro();
    }
}

// Automatic sync
// a change waits a little so a bust of taps makes one commit, and leaving the
// app flushes what is pending. Opening it pulls what other devices pushed

const ATTENTE_SYNCHRO = 20_000;
let minuterie: ReturnType<typeof setTimeout> | undefined;
let enCours = false;
let enAttente = false;
let erreurSignalee = false;


function syncActive(): boolean
{
    return Boolean(etat.sync?.jeton) && Boolean(etat.sync?.depot) && etat.sync?.auto !== false;
}


function planifierSynchro()
{
    if (syncActive())
    {
        enAttente = true;
        clearTimeout(minuterie);
        minuterie = setTimeout(() => { synchroniserMaintenant(); }, ATTENTE_SYNCHRO);
    }
}


export function synchroAEnvoyer(): boolean
{
    return enAttente;
}

export async function synchroniserMaintenant(manuelle = false): Promise<void>
{
    if (!etat.sync?.jeton || !etat.sync.depot) { if (manuelle) toast("Synchronisation non configurée"); return; }
    if (!manuelle && etat.sync.auto === false)
    {
        return;
    }
    if (enCours) { if (manuelle) toast("Synchronisation déjà en cours"); return; }
    if (!navigator.onLine) { if (manuelle) toast("Hors ligne : la synchro se fera au retour du réseau"); return; }
    enCours = true;
    enAttente = false;
    clearTimeout(minuterie);
    const depart = etat;
    try
    {
        const r = await synchroniser(depart);
        const derniere = r.etat.sync!.derniere;
        // Taps made while the request was running are merged in, not lost
        const change = etat !== depart;
        const neuf = !change ? r.etat : { ...fusionner(etat, r.etat), sync: { ...etat.sync!, derniere } };
        const reg = regler(neuf, aujourdhui());
        etat = reg.etat;
        persister();
        reg.messages.forEach(toast);
        erreurSignalee = false;
        if (manuelle)
        {
            toast(r.resume);
        }
        if (change)
        {
            planifierSynchro();
        }
    }
    catch (err)
    {
        if (manuelle || !erreurSignalee)
        {
            toast(`Synchro impossible : ${(err as Error).message.slice(0, 120)}`);
        }
        erreurSignalee = true;
        enAttente = true;
    }
    finally { enCours = false; }
}

if (typeof window !== "undefined")
{
    addEventListener("online", () => { if (enAttente) synchroniserMaintenant(); });
    document.addEventListener("visibilitychange", () =>
    {
        if (document.visibilityState === "hidden" && enAttente)
        {
            synchroniserMaintenant();
        }
    });
}


export function lireEtat(): Etat
{
    return etat;
}

export function remplacer(neuf: Etat, message?: string)
{
    etat = neuf;
    muter((e) => { return e; }, message ? [message] : []);
}


export function useEtat(): Etat
{
    useAbonnement(abonnes);
    return etat;
}

export function useToasts()
{
    useAbonnement(abonnesToast);
    return toasts;
}

// Actions

export function noter(b: Brouillon)
{
    const r = enregistrer(etat, b);
    let gain = 0;
    let ecran = 0; 
    for (const e of r.entrees)
    {
        gain += e.xp;
        ecran += e.gainEcran;
    }
    const parts = [];
    if (gain)
    {
        parts.push(`+${gain} XP`);
    }
    if (ecran)
    {
        parts.push(`+${ecran} min d'écran`);
    }
    // The rattrapage line already says +N XP, the sum above covers it
    const autres = r.messages.filter((m) => { return !m.startsWith("+"); });
    muter((e) => { return { ...e, entrees: [...e.entrees, ...r.entrees] }; },
          [parts.length ? parts.join(" - ") : "Noté", ...autres]);
}

export function supprimer(id: string)
{
    muter((e) =>
    {
        return { ...e, entrees: e.entrees.filter((x) => { return x.id !== id; }), supprimes: [...e.supprimes, id] };
    }, ["Supprimé"]);
}


export function sauverPesee(p: Omit<Pesee, "maj">)
{
    const existe = etat.pesees.some((x) => { return x.date === p.date; });
    muter((e) =>
    {
        const pesees = [...e.pesees.filter((x) => { return x.date !== p.date; }), { ...p, maj: Date.now() }];
        pesees.sort((a, b) => { return a.date.localeCompare(b.date); });
        return { ...e, pesees };
    }); 
    if (!existe)
    {
        noter({ type: "pesee", date: p.date });
    }
    else
    {
        toast("Pesée corrigée");
    }
}


export function sauverMensuration(m: Omit<Mensuration, "maj">)
{
    const cle = `mensuration:${lundi(m.date)}`;
    muter((e) =>
    {
        const autres = e.mensurations.filter((x) => { return x.date !== m.date; });
        const suite = { ...e, mensurations: [...autres, { ...m, maj: Date.now() }] };
        if (e.entrees.some((x) => { return x.type === "bonus" && x.cle === cle; }))
        {
            return suite;
        }
        const bonus = finaliser(suite, { type: "bonus", date: m.date, cle, raison: "Mensurations de la semaine",
                                        domaine: "corps" }, XP.mensuration);
        return { ...suite, entrees: [...suite.entrees, bonus] };
    }, ["Mensurations notées"]);
}


export function aujour(): Jour
{
    return aujourdhui();
}
