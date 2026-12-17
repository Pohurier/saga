// Screens card of a day : the budget, the daily goal and the free reading it unlocks
import { useEffect, useState } from "preact/hooks";
import type { Ecran, Etat, Jour } from "../core/types";
import { ecrans } from "../core/bilan";
import { delaiFinLecture, finLecture, lectureLibre, objectifDuJour } from "../core/objectif";
import { heureActuelle } from "../core/dates";
import { noter } from "./store";
import { Barre, Carte, Pastilles } from "./composants";


export function CarteEcrans({ etat, date, aujourdhui }: { etat: Etat; date: Jour; aujourdhui: boolean })
{
    const [, setReveil] = useState(0);
    // Nothing else redraws the card when the end hour comes, and the Webnovel buttons must come back
    useEffect(() =>
    {
        const delai = aujourdhui ? delaiFinLecture(etat, date, new Date()) : null;
        if (delai === null)
        {
            return undefined;
        }
        const t = setTimeout(() => { setReveil((n) => { return n + 1; }); }, delai);
        return () => { clearTimeout(t); };
    }, [etat, date, aujourdhui]);
    const ec = ecrans(etat, date);
    const objectif = objectifDuJour(etat, date);
    const faites = objectif.cases.filter((c) => { return c.fait; });
    const manque = objectif.cases.filter((c) => { return !c.fait; }).map((c) => { return c.libelle.toLowerCase(); });
    const fin = finLecture(etat)?.replace(":", "h") ?? "minuit";
    // Only today reads at this very hour, the day before is past
    const libre = aujourdhui && lectureLibre(etat, date, heureActuelle());
    return (
        <Carte titre="Écrans" rune="ᛚ">
            <Barre valeur={ec.utilise} max={ec.base + ec.gagne} ton={ec.restant < 0 ? "alerte" : "givre"} />
            <p class="aide">
                {ec.restant >= 0 ? `${ec.restant} min disponibles` : `${-ec.restant} min au-delà`} -
                {" "}{ec.base} offertes + {ec.gagne} gagnées (max {ec.plafond}) - {ec.utilise} utilisées
            </p>
            {ec.restant < 0 && (
                <p class="bandeau">
                    Dépassé de {-ec.restant} min. Aucune pénalité, rien n'est retiré : c'est noté pour être lucide,
                    et demain repart à {ec.base} min. Un geste (tâche, sport, pomodoro) en regagne
                    si tu veux continuer.
                </p>
            )}
            {aujourdhui && (
                <div>
                    <Pastilles n={faites.length} total={objectif.cases.length} label="Objectif du jour" />
                    <p class="aide">
                        {objectif.atteint && ec.libreDepuis
                            ? `Objectif du jour atteint à ${ec.libreDepuis.replace(":", "h")} : webnovel libre jusqu'à ${fin}.`
                            : objectif.atteint ? "Objectif du jour atteint." : `Objectif du jour, webnovel libre jusqu'à ${fin} une fois atteint. Il manque : ${manque.join(", ")}.`}
                    </p>
                </div>
            )}
            {(["webnovel", "jeu"] as Ecran[]).map((q) => { return (
                <div class="ligne-boutons">
                    <span>{q === "jeu" ? "Jeu" : "Webnovel"}</span>
                    {q === "webnovel" && libre
                        ? <span class="aide">libre jusqu'à {fin}</span>
                        : [10, 20, 30].map((duree) => { return (
                            <button type="button" class="petit" onClick={() => noter({ type: "ecran", date, quoi: q,
                                minutes: duree })}>
                                +{duree}
                            </button>
                        ); })}
                </div>
            ); })}
            <p class="aide">Finis les histoires commencées avant d'en ouvrir une nouvelle. Lire debout ou en marchant, c'est encore mieux.</p>
        </Carte>
    );
}
