// What changed in the app, shown once per device. Newest release first, one short line a novelty
import type { Etat, Jour } from "./types";

export interface Version { id: Jour; lignes: string[] }

export const NOUVEAUTES: Version[] = [
    {
        id: "2026-12-17",
        lignes: [
            "Jour : une bascule Hier pour compléter la veille, ouverte d'elle-même s'il y manque l'essentiel",
            "Objectif du jour atteint, webnovel libre jusqu'à minuit (heure réglable dans Plus)",
            "Corps : des repères sur la courbe pour expliquer un saut de poids",
            "Un mode oublié se déclare encore jusqu'à 3 jours après",
            "Plus : une carte Notes, rien que pour toi, lue par aucun calcul",
        ],
    },
];


// The releases this device hasn't seen, newest first. A state born on or after a release has
// nothing new to learn from it : a fresh install starts on the app as it is
export function nouveautesAMontrer(etat: Etat, vue: Jour | null, liste: Version[] = NOUVEAUTES): Version[]
{
    return liste.filter((v) => { return (vue === null || v.id > vue) && etat.creeLe < v.id; });
}
