// Capture beforeinstallprompt at startup because browsers fire it once, often
// before the More tab is ever opened
import { useAbonnement } from "./abonnement";


interface InviteInstallation extends Event
{
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export type EtatInstallation = "installee" | "invite" | "ios" | "menu";

let invite: InviteInstallation | null = null;
let installee = false;
const abonnes = new Set<() => void>();
function prevenir()
{
    for (const f of abonnes)
    {
        f();
    }
}


function autonome(): boolean
{
    return matchMedia("(display-mode: standalone)").matches
        || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}


export function ecouterInstallation()
{
    installee = autonome();
    addEventListener("beforeinstallprompt", (e) =>
    {
        // The browser mini-infobar stays hidden, our button replays the event
        e.preventDefault();
        invite = e as InviteInstallation;
        prevenir();
    });
    addEventListener("appinstalled", () =>
    {
        installee = true;
        invite = null;
        prevenir();
    });
} 


function etatActuel(): EtatInstallation
{
    let etat: EtatInstallation = "menu";
    if (installee)
    {
        etat = "installee";
    }
    else if (invite)
    {
        etat = "invite";
    }
    // iOS has no install event at all, only the Share sheet
    else if (/iphone|ipad|ipod/i.test(navigator.userAgent))
    {
        etat = "ios";
    }
    return etat;
}

export async function installer(): Promise<boolean>
{
    let accepte = false;
    if (invite)
    {
        const e = invite;
        // The event can be used only once
        invite = null;
        await e.prompt();
        accepte = (await e.userChoice).outcome === "accepted";
        prevenir();
    }
    return accepte;
}


export function useInstallation(): EtatInstallation
{
    useAbonnement(abonnes);
    return etatActuel();
}
