// Store the pomodoro timer in localStorage for cross-tab sharing while the app
// shell watches for expiry when leaving the Forge tab

// fini : the work phase is over and waits for its answer, which survives a tab change
export interface Minuteur { phase: "travail" | "pause"; debut: number; duree: number; fini?: boolean }
const CLE_MINUTEUR = "saga-minuteur";


// The last timer written, the truth while storage refuses to keep it (full quota)
let enMemoire: Minuteur | null = null;
let stockageRefuse = false;

export function lireMinuteur(): Minuteur | null
{
    if (stockageRefuse)
    {
        return enMemoire;
    }
    try { return JSON.parse(localStorage.getItem(CLE_MINUTEUR) ?? "null"); } catch { return enMemoire; }
}


export function ecrireMinuteur(m: Minuteur | null)
{
    enMemoire = m;
    try
    {
        if (m)
        {
            localStorage.setItem(CLE_MINUTEUR, JSON.stringify(m));
        }
        else
        {
            localStorage.removeItem(CLE_MINUTEUR);
        }
        stockageRefuse = false;
    }
    catch
    {
        // The timer lives in memory until storage accepts a write again
        stockageRefuse = true;
    }
}

// WARN : the end of a session is only seen while the page is open, a phone asleep in a
// pocket learns it at the next opening. Only a push notifcation would fix it

// HACK - mobile Chrome throws on new Notification(), use the worker when available
// Never throws because the "Pomodoro terminé" question must not depend on it
// https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/showNotification
function prevenir(texte: string)
{
    // Chrome block vibrate before the 1st tap on the page, a reload ends tere
    try
    {
        if (navigator.userActivation?.hasBeenActive ?? true)
        {
            navigator.vibrate?.([200, 100, 200]);
        }
    }
    catch { /* no vibration motor */ }
    if (!("Notification" in window) || Notification.permission !== "granted")
    {
        return;
    }
    const options = { body: texte, icon: "./icone.svg" };
    const direct = () =>
    {
        try
        {
            new Notification("Saga", options);
        }
        catch { /* the sound of silence, the screen says it anyway */ }
    };
    if ("serviceWorker" in navigator)
    {
        navigator.serviceWorker.getRegistration()
            .then((r) => { return r ? r.showNotification("Saga", options) : direct(); })
            .catch(direct);
    }
    else
    {
        direct();
    }
}


function echu(m: Minuteur | null, maintenant: number): m is Minuteur
{
    return m !== null && !m.fini && m.debut + m.duree * 60000 <= maintenant;
}


// Run every second by the shell. Acquire a web lock to prevent 2 tabs ticking in
// the same second from announcing the end twice, then re-read the timer under it
export function verifierMinuteur(maintenant = Date.now())
{
    if (!echu(lireMinuteur(), maintenant))
    {
        return;
    }
    const verrous = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!verrous)
    {
        conclure(maintenant);
        return;
    }
    verrous.request(CLE_MINUTEUR, { ifAvailable: true }, (v) => { if (v) conclure(maintenant); })
        .catch(() => { conclure(maintenant); });
}


// Save the finished phase before notifying to prevent later ticks from firing twice
function conclure(maintenant: number)
{
    const m = lireMinuteur();
    if (!echu(m, maintenant))
    {
        return;
    }
    if (m.phase === "travail")
    {
        ecrireMinuteur({ ...m, fini: true });
        prevenir("Pomodoro terminé. Pause : regarde au loin.");
    }
    else
    {
        ecrireMinuteur(null);
        prevenir("Fin de la pause.");
    }
}
