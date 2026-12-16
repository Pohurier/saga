// Actions on what only explains the profile, curve markers and free notes : no rule reads them
import type { Repere } from "../core/types";
import { nouvelId } from "../core/etat";
import { muter } from "./store";


export function ajouterRepere(r: Omit<Repere, "id" | "maj">)
{
    const neuf: Repere = { ...r, id: nouvelId(), maj: Date.now() };
    muter((e) => { return { ...e, reperes: [...(e.reperes ?? []), neuf] }; }, ["Repère ajouté"]);
}


// The tombstone keeps it dead on the other devices
export function retirerRepere(id: string)
{
    muter((e) =>
    {
        return { ...e, reperes: (e.reperes ?? []).filter((x) => { return x.id !== id; }),
                 supprimes: [...e.supprimes, id] };
    }, ["Repère retiré"]);
}

// Saved while typing : a message at every pause would be noise
export function sauverNotes(texte: string)
{
    muter((e) => { return { ...e, notes: { texte, maj: Date.now() } }; });
}
