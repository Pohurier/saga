// Weight chart : daily weigh-ins as faint dots, the 7 day mean as the line that
// matters, the profile's target as a dashed reference. Touch or hover shows values
import { useState } from "preact/hooks";
import type { Pesee, Repere } from "../core/types";
import { ajouterJours, ecartJours, joli } from "../core/dates";
import { moyenne7 } from "../core/tendance";
import { REPERES } from "../config";
import { fr1 } from "./composants";

const L = 360;
const H = 200;
const G = 34;
const D = 8;
const HAUT = 10;
const BAS = 22;


interface PropsGraphique { pesees: Pesee[]; jours: number; cible?: number; reperes?: Repere[] }

export function Graphique({ pesees, jours, cible, reperes = [] }: PropsGraphique)
{
    // Index into one scale's point array - using it on anoter scale would pick the wrong day
    const [pointe, setSurvol] = useState<{ i: number; jours: number } | null>(null);
    const survol = pointe?.jours === jours ? pointe.i : null;
    if (pesees.length < 2)
    {
        return <p class="aide">Le graphique apparaît après deux pesées.</p>;
    }
    const fin = pesees[pesees.length - 1].date;
    const debut = ajouterJours(fin, -(jours - 1));
    const vues = pesees.filter((p) => { return p.date >= debut; });
    // Skip days with fewer than 3 weigh-ins in the week when drawing the mean line
    const moyennes: { date: string; m: number }[] = [];
    for (const p of vues)
    {
        const m = moyenne7(pesees, p.date);
        if (m !== null)
        {
            moyennes.push({ date: p.date, m });
        }
    }
    // The target only stretches the axis on a long view, close up it would flatten the data
    const valeurs = vues.map((p) => { return p.poids; });
    if (cible && jours > 60)
    {
        valeurs.push(cible);
    }
    const min = Math.floor(Math.min(...valeurs) - 0.5);
    const max = Math.ceil(Math.max(...valeurs) + 0.5);
    const x = (d: string) => { return G + (ecartJours(debut, d) / Math.max(1, jours - 1)) * (L - G - D); };
    const y = (v: number) => { return HAUT + (1 - (v - min) / (max - min)) * (H - HAUT - BAS); };
    const pas = max - min > 8 ? 2 : 1;
    const graduations: number[] = [];
    for (let v = Math.ceil(min / pas) * pas; v <= max; v += pas)
    {
        graduations.push(v);
    }
    let ligne = "";
    moyennes.forEach((p, i) => { ligne += `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.m).toFixed(1)}`; });
    const actif = survol !== null ? vues[survol] : null;
    const moyActif = actif ? moyennes.find((m) => { return m.date === actif.date; })?.m : undefined;
    const visibles = reperes.filter((r) => { return r.fin >= debut && r.debut <= fin; });
    const repereActif = actif ? visibles.find((r) => { return r.debut <= actif.date && actif.date <=
                                                      r.fin; }) : undefined;
    // A one day marker still gets a visible width, half a day each side
    const demi = (L - G - D) / Math.max(1, jours - 1) / 2;
    const bord = (d: string, cote: number) => { return Math.min(L - D, Math.max(G, x(d) + cote * demi)); };

    const toucher = (e: PointerEvent) =>
    {
        const svg = e.currentTarget as SVGSVGElement;
        const r = svg.getBoundingClientRect();
        const px = ((e.clientX - r.left) / r.width) * L;
        let best = 0;
        vues.forEach((p, i) => { if (Math.abs(x(p.date) - px) < Math.abs(x(vues[best].date) - px)) best = i; });
        setSurvol({ i: best, jours });
    };

    return (
        <figure class="graphique">
            <svg viewBox={`0 0 ${L} ${H}`} role="img" aria-label={`Poids sur ${jours} jours`}
                 onPointerMove={toucher} onPointerDown={toucher} onPointerLeave={() => setSurvol(null)}>
                {visibles.map((r) => { return (
                    <rect x={bord(r.debut, -1)} width={bord(r.fin, 1) - bord(r.debut, -1)} y={HAUT}
                          height={H - HAUT - BAS} class="repere" />
                ); })}
                {graduations.map((v) => { return (
                    <g>
                        <line x1={G} x2={L - D} y1={y(v)} y2={y(v)} class="grille" />
                        <text x={G - 6} y={y(v) + 4} class="axe" text-anchor="end">{v}</text>
                    </g>
                ); })}
                <text x={G} y={H - 6} class="axe">{joli(debut)}</text>
                <text x={L - D} y={H - 6} class="axe" text-anchor="end">{joli(fin)}</text>
                {cible !== undefined && cible >= min && cible <= max && (
                    <g>
                        <line x1={G} x2={L - D} y1={y(cible)} y2={y(cible)} class="cible" />
                        <text x={L - D} y={y(cible) - 4} class="axe" text-anchor="end">cible {fr1(cible)}</text>
                    </g>
                )}
                {vues.map((p) => { return <circle cx={x(p.date)} cy={y(p.poids)} r={jours > 120 ? 1.6 : 2.6} class="point" />; })}
                <path d={ligne} class="moyenne" />
                {actif && (
                    <g>
                        <line x1={x(actif.date)} x2={x(actif.date)} y1={HAUT} y2={H - BAS} class="curseur" />
                        <circle cx={x(actif.date)} cy={y(actif.poids)} r={4.5} class="point-actif" />
                    </g>
                )}
            </svg>
            <figcaption class="legende">
                {actif
                    ? <span>
                        <strong>{joli(actif.date, true)}</strong> - pesée {fr1(actif.poids)} kg
                        {moyActif ? ` - moyenne 7 j ${fr1(moyActif)} kg` : ""}
                        {repereActif ? ` - ${repereActif.libelle ?? REPERES[repereActif.type]}` : ""}
                    </span>
                    : <span>
                        <i class="cle-point" /> pesées <i class="cle-ligne" /> moyenne 7 jours
                        {visibles.length > 0 && <><i class="cle-repere" /> repères</>}
                    </span>}
            </figcaption>
        </figure>
    );
}
