import { afterEach, describe, expect, it, vi } from "vitest";

const CLE = "saga-minuteur";

// Mock storage, window and bidon lock manager (libre=false simulates a seperate tab holding the lock)
// The lock is granted later, like the real one, and pendant run while it's awaited
function onglet(libre: boolean, pendant?: () => void)
{
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (k: string) => { return m.get(k) ?? null; },
        setItem: (k: string, v: string) => { m.set(k, v); },
        removeItem: (k: string) => { m.delete(k); },
    });
    const notifications: string[] = [];
    vi.stubGlobal("window", { Notification: {} });
    vi.stubGlobal("Notification", Object.assign(function (_: string, o: { body: string })
    {
        notifications.push(o.body);
    }, { permission: "granted" }));
    vi.stubGlobal("navigator", { locks: { request: async (_: string, __: unknown, f: (v: unknown) => void) =>
    {
        await Promise.resolve();
        pendant?.();
        f(libre ? {} : null);
    } } });
    m.set(CLE, JSON.stringify({ phase: "travail", debut: 0, duree: 25 }));
    return { m, notifications };
}

// Flush pending microtasks to let the lock grant and run its callback
function tour(): Promise<void>
{
    return new Promise((r) => { setTimeout(r); });
}

async function minuteur()
{
    vi.resetModules();
    return import("../src/ui/minuteur");
}


describe("pomodoro end across tabs", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });

    it("leaves the end to the tab holding the lock", async () =>
    {
        const t = onglet(false);
        (await minuteur()).verifierMinuteur(26 * 60000);
        await tour();
        expect(JSON.parse(t.m.get(CLE)!).fini).toBeUndefined();
        expect(t.notifications).toEqual([]);
    });

    it("announces the end once, however many ticks follow", async () =>
    {
        const t = onglet(true);
        const mod = await minuteur();
        mod.verifierMinuteur(26 * 60000);
        mod.verifierMinuteur(26 * 60000 + 1000);
        await tour();
        expect(JSON.parse(t.m.get(CLE)!).fini).toBe(true);
        expect(t.notifications).toEqual(["Pomodoro terminé. Pause : regarde au loin."]);
    });

    it("reads the timer again under the lock : another tab may have ended it while it waited", async () =>
    {
        const fini = JSON.stringify({ phase: "travail", debut: 0, duree: 25, fini: true });
        const t = onglet(true, () => { t.m.set(CLE, fini); });
        (await minuteur()).verifierMinuteur(26 * 60000);
        await tour();
        expect(t.notifications).toEqual([]);
    });
});
