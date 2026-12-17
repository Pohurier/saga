// "Quoi de neuf" sheet, once per device after an update
import { useState } from "preact/hooks";
import type { Etat, Jour } from "../core/types";
import { NOUVEAUTES, nouveautesAMontrer } from "../core/nouveautes";
import { Feuille } from "./composants";

// The newest release this device has shown, screen state that never syncs
const CLE_VUES = "saga-nouveautes-vues";


function lireVue(): Jour | null
{
    try
    {
        return localStorage.getItem(CLE_VUES);
    }
    catch
    {
        return null;
    }
}


// Read again from the state at each draw : a device opening on an empty state learns its real
// creation day from the 1st sync
export function Nouveautes({ etat }: { etat: Etat })
{
    const [vue, setVue] = useState(lireVue);
    const versions = nouveautesAMontrer(etat, vue);
    const fermer = () =>
    {
        // Never written backwards : an older tab closing late must not bring a newer release back
        const deja = lireVue();
        const lue = deja !== null && deja > NOUVEAUTES[0].id ? deja : NOUVEAUTES[0].id;
        try
        {
            localStorage.setItem(CLE_VUES, lue);
        }
        catch { /* storage refused : the whole app says it already, the sheet comes back next time */ }
        setVue(lue);
    };
    return (
        <Feuille titre="Quoi de neuf" ouverte={versions.length > 0} fermer={fermer}>
            <ul class="liste">
                {versions.flatMap((v) => { return v.lignes; }).map((l) => { return <li>{l}</li>; })}
            </ul>
            <button type="button" class="principal" onClick={fermer}>Compris</button>
        </Feuille>
    );
}
