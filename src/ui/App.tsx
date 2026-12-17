// Shell : header with level, the 5 tabs, toasts
import { useEffect, useState } from "preact/hooks";
import { muter, synchroniserMaintenant, useEtat, useToasts, aujour } from "./store";
import { niveau, rang, xpTotal } from "../core/bilan";
import { modeDu } from "../core/etat";
import { MODES } from "../config";
import { Barre } from "./composants";
import { Jour } from "./Jour";
import { Corps } from "./Corps";
import { Forge } from "./Forge";
import { SagaVue } from "./Saga";
import { Plus } from "./Plus";
import { Nouveautes } from "./Nouveautes";
import { verifierMinuteur } from "./minuteur";

const ONGLETS = [
    { id: "jour", rune: "ᛞ", nom: "Jour" },
    { id: "corps", rune: "ᚢ", nom: "Corps" },
    { id: "forge", rune: "ᚲ", nom: "Forge" },
    { id: "saga", rune: "ᛋ", nom: "Saga" },
    { id: "plus", rune: "ᛉ", nom: "Plus" },
] as const;


type Onglet = typeof ONGLETS[number]["id"];

export function App()
{
    const etat = useEtat();
    const toasts = useToasts();
    // An unknown fragment (#habitudes) opens the day, not an empty screen
    const [onglet, setOnglet] = useState<Onglet>(() =>
    {
        const h = location.hash.slice(1);
        return ONGLETS.some((o) => { return o.id === h; }) ? h as Onglet : "jour";
    });


    // Settle bonuses at opening and when the app comes back to the foreground
    useEffect(() =>
    {
        const regler = () =>
        {
            muter((e) => { return e; });
            synchroniserMaintenant();
        };
        regler();
        const f = () => { if (document.visibilityState === "visible") regler(); };
        document.addEventListener("visibilitychange", f);
        return () => { document.removeEventListener("visibilitychange", f); };
    }, []);


    useEffect(() => { history.replaceState(null, "", "#" + onglet); scrollTo(0, 0); }, [onglet]);

    // The "Pomodoro terminé" notice comes whichever tab is shown, not only the Forge
    useEffect(() =>
    {
        const t = setInterval(() => { verifierMinuteur(); }, 1000);
        return () => { clearInterval(t); };
    }, []);

    const xp = xpTotal(etat);
    const n = niveau(xp);
    const mode = modeDu(etat, aujour());

    return (
        <div class="appli">
            <header class="entete">
                <div class="entete-ligne">
                    <div>
                        <div class="rang">{rang(etat, n.niveau)}</div>
                        <div class="niveau">Niveau {n.niveau} - {xp.toLocaleString("fr-FR")} XP</div>
                    </div>
                    {mode !== "normal" && (
                        <span class="puce-mode">{MODES[mode].icone} {MODES[mode].libelle}</span>
                    )}
                </div>
                <Barre valeur={n.dans} max={n.pour} />
            </header>

            <main>
                {onglet === "jour" && <Jour />}
                {onglet === "corps" && <Corps />}
                {onglet === "forge" && <Forge />}
                {onglet === "saga" && <SagaVue />}
                {onglet === "plus" && <Plus />}
            </main>

            <Nouveautes etat={etat} />

            <div class="toasts" aria-live="polite">
                {toasts.map((t) => { return <div class="toast" key={t.id}>{t.texte}</div>; })}
            </div>

            <nav class="onglets">
                {ONGLETS.map((o) => { return (
                    <button type="button" class={o.id === onglet ? "actif" : ""} onClick={() => setOnglet(o.id)}
                            aria-current={o.id === onglet ? "page" : undefined}>
                        <span class="rune">{o.rune}</span>
                        <span>{o.nom}</span>
                    </button>
                ); })}
            </nav>
        </div>
    );
}
