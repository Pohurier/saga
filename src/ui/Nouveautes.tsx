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


export function Nouveautes({ etat }: { etat: Etat })
{
    const [versions, setVersions] = useState(() => { return nouveautesAMontrer(etat, lireVue()); });
    const fermer = () =>
    {
        try
        {
            localStorage.setItem(CLE_VUES, NOUVEAUTES[0].id);
        }
        catch { /* storage refused : the sheet comes back at the next opening */ }
        setVersions([]);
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
