// Settlement run at every opening and after every action. It grants the bonuses
// that depend on time passing (weekly trend, punctuality week, weight milestones
// comeback quests) and unlocks achievements. Idempotent : each bonus has a key
import type { Entree, Etat, Jour, Quete, Revision } from "./types";
import { BUDGET_MAX, BUDGET_MIN_PLANCHER, PAS_PALIER, XP } from "../config";
import { ajouterJours, lundi, ouvre } from "./dates";
import { jourNormal, modeDu, nouvelId } from "./etat";
import { finaliser } from "./regles";
import { moyenne7, pente, zone } from "./tendance";
import { bornesSaga, sagaDu } from "./bilan";
import { reglerCommuns } from "./communs";
import { defCatalogue } from "./defis";
import { SUCCES, titreSucces } from "./succes";


// Key of a comeback quest's reward, followed by the quest id
export const PREFIXE_QUETE = "quete:";

export const CONSOMMATION: ReadonlySet<string> = new Set(["ecran", "plaisir", "joker", "cafe", "bonus"]);   

function aBonus(etat: Etat, cle: string): boolean
{
    return etat.entrees.some((e) => { return e.type === "bonus" && e.cle === cle; });
}

// Gestures the user made (excluding screen slots, treats and bonuses)
function gestes(etat: Etat, debut: Jour, fin: Jour): number
{
    let n = 0;
    for (const e of etat.entrees)
    {
        if (e.date >= debut && e.date <= fin && !CONSOMMATION.has(e.type))
        {
            n++;
        }
    }
    return n;
}


function joursPonctuels(etat: Etat, debut: Jour, fin: Jour): number
{
    const jours = new Set<Jour>();
    for (const e of etat.entrees)
    {
        if (e.type === "ponctuel" && e.date >= debut && e.date <= fin && ouvre(e.date))
        {
            jours.add(e.date);
        }
    }
    return jours.size;
}

export interface Reglement { etat: Etat; messages: string[] }


export function regler(depart: Etat, aujour: Jour): Reglement
{
    let etat = depart;
    const messages: string[] = [];
    const ajoute = (date: Jour, cle: string, raison: string, xp: number, domaine: Entree["domaine"]) =>
    {
        if (aBonus(etat, cle))
        {
            return;
        }
        const bonus = finaliser(etat, { type: "bonus", date, cle, raison, domaine }, xp);
        etat = { ...etat, entrees: [...etat.entrees, bonus] };
        messages.push(`${raison} (+${xp} XP)`);
    };

    // Completed weeks since the start
    for (let l = lundi(etat.creeLe); ajouterJours(l, 6) < aujour; l = ajouterJours(l, 7))
    {
        const dimanche = ajouterJours(l, 6);
        const z = zone(pente(etat.pesees, dimanche, 14));
        if (z === "bande")
        {
            ajoute(dimanche, `tendance:${l}`, "Semaine dans la bande 0,5-1 kg/sem", XP.tendanceBande, "corps");
        }
        if (z === "douce")
        {
            ajoute(dimanche, `tendance:${l}`, "Tendance qui descend doucement", XP.tendanceDouce, "corps");
        }
        if (joursPonctuels(etat, l, dimanche) >= 4)
        {
            ajoute(dimanche, `ponctuel:${l}`, "Semaine à l'heure (4 jours sur 5)", XP.ponctuelSemaine, "forge");
        }
    }

    // Weight milestones : on the 7 day mean, only those crossed while using the app
    const m = moyenne7(etat.pesees, aujour);
    if (m !== null)
    {
        // The highest 7 day mean sice the start decides every milestone at once. A weigh-in dated
        // after the settled day, imported or mistyped, never counts as a weight already lost
        let haut = 0;
        for (const p of etat.pesees)
        {
            if (p.date >= etat.creeLe && p.date <= aujour)
            {
                haut = Math.max(haut, moyenne7(etat.pesees, p.date) ?? 0);
            }
        }
        // Every multiple of 5 kg crossed on the way down, from anyone's starting weight
        for (let palier = Math.floor(haut / PAS_PALIER) * PAS_PALIER; palier > m; palier -= PAS_PALIER)
        {
            ajoute(aujour, `palier:${palier}`, `Sous les ${palier} kg en moyenne sur 7 jours`, XP.palier, "corps");
        }
    }

    // Reward planned disruptions (C2) once they actually start, ignoring any trip
    // called off before its 1st day
    for (const p of etat.modes)
    {
        if (p.planifie && p.debut > etat.creeLe && p.debut <= aujour)
        {
            ajoute(p.debut, `prepa:${p.id}`, "Perturbation préparée à l'avance", XP.modePlanifie, "esprit");
        }
    }

    // FIXME : une quête s'ouvre aussi après une maladie non déclarée, sans moyen de l'annuler

    // Comeback quest after 2 silent normal days, or at the end of a disruption
    const active = etat.quetes.find((q) => { return q.debut <= aujour && aujour <= q.fin; });
    if (!active && jourNormal(etat, aujour))
    {
        const hier = ajouterJours(aujour, -1);
        const avant = ajouterJours(aujour, -2);
        const silence = jourNormal(etat, hier) && jourNormal(etat, avant)
            && gestes(etat, avant, hier) === 0 && gestes(etat, etat.creeLe, ajouterJours(avant, -1)) > 0;
        const finMode = !jourNormal(etat, hier) && modeDu(etat, hier) !== "normal";
        const dejaLancee = etat.quetes.some((q) => { return q.debut === aujour; });
        if ((silence || finMode) && !dejaLancee && hier >= etat.creeLe)
        {
            const q: Quete = { id: nouvelId(), debut: aujour, fin: ajouterJours(aujour, 1),
                               raison: finMode ? "Retour de perturbation" : "Retour après une pause" };
            etat = { ...etat, quetes: [...etat.quetes, q] };
            messages.push("Quête de retour : 3 petits gestes en 2 jours");
        }
    }
    for (const q of etat.quetes)
    {
        if (gestes(etat, q.debut, q.fin) >= 3)
        {
            ajoute(q.fin < aujour ? q.fin : aujour, PREFIXE_QUETE + q.id, "Quête de retour accomplie", XP.queteRetour,
                   "esprit");
        }
    }


    // Validate journal-backed saga challenges automatically during settlement
    for (const saga of etat.sagas)
    {
        const { debut, fin } = bornesSaga(etat, saga.numero);
        if (debut > aujour)
        {
            continue;
        }
        const borne = fin < aujour ? fin : aujour; 
        for (const d of saga.defis)
        {
            const suivi = defCatalogue(d)?.suivi;
            if (!suivi)
            {
                continue;
            }
            const lignes = etat.entrees.filter((e) => { return e.type === "defi" &&
                                                       e.saga === saga.numero && e.defi === d.id; });
            const fait = suivi(etat, debut, borne).fait;
            // Revoke the challenge and its XP if its proving entry was deleted
            if (lignes.length && !fait)
            {
                const morts = new Set(lignes.map((e) => { return e.id; }));
                etat = { ...etat, entrees: etat.entrees.filter((e) => { return !morts.has(e.id); }),
                         supprimes: [...etat.supprimes, ...morts] };
                messages.push(`Défi retiré : ${d.titre}, ce qui le prouvait a été supprimé`);
                continue;
            }
            if (lignes.length || !fait)
            {
                continue;
            }
            const accompli = finaliser(etat, { type: "defi", date: borne, saga: saga.numero, defi: d.id });
            etat = { ...etat, entrees: [...etat.entrees, accompli] };
            messages.push(`Défi accompli : ${d.titre} (+${accompli.xp} XP)`);
        }
    }


    const communs = reglerCommuns(etat, aujour);
    etat = communs.etat;
    messages.push(...communs.messages);

    // Achievements, unlocked once and never taken back
    const connus = new Set(etat.succes.map((s) => { return s.id; }));
    const obtenus = [];
    for (const s of SUCCES)
    {
        if (connus.has(s.id) || !s.test(etat, aujour))
        {
            continue;
        }
        obtenus.push({ id: s.id, date: aujour });
        messages.push(`Haut fait : ${titreSucces(etat, s)}`);
    }
    if (obtenus.length)
    {
        etat = { ...etat, succes: [...etat.succes, ...obtenus] };
    }
    return { etat, messages };
}


// At the end of each saga the treat budget is reviewed against the 6 week trend
// It's only a proposal, the user decides (autonomy, B1)
// The answer to a budget review, once per saga : a second tap or another tab finds it answered
// Declined, the review is still kept with the current values
export function repondreRevision(etat: Etat, r: Revision, accepte: boolean, maintenant: number): Etat
{
    if (etat.budget.revisions.some((x) => { return x.date >= sagaDu(etat, r.date).debut; }))
    {
        return etat;
    }
    const b = etat.budget;
    const budget = accepte ? { plancher: r.plancher, plafond: r.plafond, revisions: [...b.revisions,
        r], maj: maintenant }
        : { ...b, revisions: [...b.revisions, { ...r, plancher: b.plancher, plafond: b.plafond,
                                               raison: "Budget conservé" }] };
    return { ...etat, budget };
}


export function propositionRevision(etat: Etat, aujour: Jour): Revision | null
{
    const saga = sagaDu(etat, aujour);
    if (saga.numero < 2)
    {
        return null;
    }
    const finPrec = ajouterJours(saga.debut, -1);
    if (finPrec < etat.creeLe)
    {
        return null;
    }
    if (etat.budget.revisions.some((r) => { return r.date >= saga.debut; }))
    {
        return null;
    }
    const p = pente(etat.pesees, finPrec, 42, 12);
    const z = zone(p);
    let { plancher, plafond } = etat.budget;
    let raison: string;
    switch (z)
    {
        case "rapide":
            plancher += 1; plafond += 1;
            raison = "La perte est plus rapide que 1,2 kg/sem : un peu plus de marge pour tenir sur la durée";
            break;
        case "bande":
            plafond += 1;
            raison = "Six semaines dans la bande : le plafond monte d'un cran";
            break;
        case "vive":
            raison = "Un peu plus vite que la bande : le budget reste le même";
            break;
        case "douce":
            raison = "Ça descend doucement : le budget reste le même";
            break;
        case "stable": case "hausse":
            // The ceiling keeps one treat above the floor, and a stall never raises it
            if (plafond - 1 >= plancher + 1)
            {
                plafond -= 1;
                raison = "La tendance stagne : le plafond baisse d'un cran, le plancher ne bouge pas";
            }
            else
            {
                raison = "La tendance stagne, le plafond est déjà au plus bas : le budget reste le même";
            }
            break;
        default:
            raison = "Pas assez de pesées sur la saga : le budget reste le même";
    }
    // Clamp proposal to BUDGET_MAX because a backup reload caps at 20 anyway
    plancher = Math.min(BUDGET_MAX, Math.max(BUDGET_MIN_PLANCHER, plancher));
    plafond = Math.min(BUDGET_MAX, Math.max(plancher, plafond));
    return { date: aujour, plancher, plafond, raison };
}
