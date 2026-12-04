import { afterEach, describe, expect, it, vi } from "vitest";
import type { Etat, ProjetCommun } from "../src/core/types";
import { communsLus, etatDepuis, etatVide, MAJ_MAX } from "../src/core/etat";
import { ajouterEtape, auteurs, closLe, cloreCommun, cocher, communsVisibles, creerCommun, decocher, fusionCommuns,
        renommerCommun, renommerEtape, retirerCommun, retirerEtape, rouvrirCommun } from "../src/core/communs";
import { fusionner, importerSauvegarde } from "../src/core/fusion";
import { regler } from "../src/core/reglement";
import { synchroniser } from "../src/core/sync";
import { empreinte, fichierCommun } from "../src/core/syncCommuns";
import { XP } from "../src/config";


const J = "2026-12-04";
const ICI = "compte/donnees#main";
const jamais = () => { return 0.99; };

function personne(profil: string): Etat  
{
    return reglee({ ...etatVide("2026-11-30"), profil });
}

// What a sync of the shared files does : the projects travel, the journals don't
function recevoir(chez: Etat, ...autres: Etat[]): Etat
{
    let communs = fusionCommuns(chez.communs ?? [], []);
    for (const a of autres)
    {
        communs = fusionCommuns(communs, a.communs ?? []);
    }
    return regler({ ...chez, communs }, J).etat;
}

function coche(e: Etat, etape: number, t: number): Etat
{
    const p = e.communs![0];
    return regler(cocher(e, p.id, p.etapes[etape].id, J, t, jamais).etat, J).etat;
}


function decoche(e: Etat, etape: number, t: number): Etat
{
    const p = e.communs![0];
    return regler(decocher(e, p.id, p.etapes[etape].id, t), J).etat;
}

// XP of the steps and of the closing, the achievements and other bonuses left out
function gains(e: Etat): number[]
{
    return e.entrees.filter((x) => { return x.type === "etape" || (x.type === "bonus" && x.cle.startsWith("commun:")); })
        .map((x) => { return x.xp; }).sort((a, b) => { return a - b; });
}

// Alice and Bob hold the same project of 2 steps
function duo(): [Etat, Etat, string]
{
    let a = creerCommun(personne("alice"), "Potager", "esprit", 1);
    const id = a.communs![0].id;
    a = ajouterEtape(a, id, "Bêcher", 2);
    a = ajouterEtape(a, id, "Semer", 3);
    // Ids of the same millisecond sort at random, the merge puts them in the order the tests index
    a = recevoir(a);
    return [a, recevoir(personne("bob"), a), id];
}


describe("shared projects : points", () =>
{
    it("pays the person who ticks, not the others", () =>
    {
        let [a, b] = duo();
        a = coche(a, 0, 10);
        b = recevoir(b, a);
        expect(gains(a)).toEqual([XP.etape]);
        expect(gains(b)).toEqual([]);
        expect(auteurs(b.communs![0].etapes[0])).toEqual(["alice"]);
        expect(a.entrees.find((x) => { return x.type === "etape"; })!.domaine).toBe("esprit");
    });

    it("pays both when they tick the same step offline, and a second tap nothing", () =>
    {
        let [a, b] = duo();
        a = coche(a, 0, 10);
        b = coche(b, 0, 10);
        [a, b] = [recevoir(a, b), recevoir(b, a)];
        a = coche(a, 0, 20);
        expect([gains(a), gains(b)]).toEqual([[XP.etape], [XP.etape]]);
        expect(auteurs(a.communs![0].etapes[0])).toEqual(["alice", "bob"]);
    });

    it("leaves the other's tick when one takes theirs back", () =>
    {
        let [a, b] = duo();
        a = coche(a, 0, 10);   
        b = decoche(coche(b, 0, 11), 0, 99);
        [a, b] = [recevoir(a, b), recevoir(b, a)];
        expect(auteurs(a.communs![0].etapes[0])).toEqual(["alice"]);
        expect([gains(a), gains(b)]).toEqual([[XP.etape], []]);
    });

    it("pays the closing once to each person who did a step, whoever closes", () =>
    {
        let [a, b, id] = duo();
        let c = recevoir(personne("carole"), a);
        a = coche(a, 0, 10);  
        b = recevoir(coche(b, 1, 11), a);
        b = regler(cloreCommun(b, id, J, 12), J).etat;
        a = recevoir(recevoir(a, b), b);
        c = recevoir(c, b);
        expect([gains(a), gains(b), gains(c)]).toEqual([[XP.etape, XP.projetClos], [XP.etape, XP.projetClos], []]);
        expect(a.succes.map((s) => { return s.id; })).toContain("projet");  
        expect(c.succes.map((s) => { return s.id; })).not.toContain("projet");
    });

    it("suspends a closing when a step was added offline, and takes the reward back", () =>
    {
        let [a, b, id] = duo();
        a = regler(cloreCommun(coche(coche(a, 0, 10), 1, 11), id, J, 12), J).etat;
        expect(gains(a)).toEqual([XP.etape, XP.etape, XP.projetClos]);
        b = ajouterEtape(b, id, "Arroser", 12);
        a = recevoir(a, b);
        expect(closLe(a.communs![0])).toBeNull();
        expect(gains(a)).toEqual([XP.etape, XP.etape]);
        // Once the missing step is done the closing holds again, paid once
        const reste = a.communs![0].etapes.findIndex((e) => { return !auteurs(e).length; });
        a = coche(a, reste, 20);
        expect(gains(a)).toEqual([XP.etape, XP.etape, XP.etape, XP.projetClos]);
    });


    it("takes the reward back on a reopening, and keeps everything on a removal", () =>
    {
        const [depart, , id] = duo();
        const clos = regler(cloreCommun(coche(coche(depart, 0, 10), 1, 11), id, J, 12), J).etat;
        expect(gains(regler(rouvrirCommun(clos, id, 13), J).etat)).toEqual([XP.etape, XP.etape]);
        const retire = regler(retirerCommun(clos, id), J).etat;
        expect(communsVisibles(retire)).toEqual([]);
        expect(gains(retire)).toEqual([XP.etape, XP.etape, XP.projetClos]);
    });


    it("refuses a closing with a step left, an empty project or a change once closed", () =>
    {
        const [a, , id] = duo();
        expect(closLe(cloreCommun(coche(a, 0, 10), id, J, 12).communs![0])).toBeNull();
        const vide = creerCommun(personne("alice"), "Vide", "forge", 1);
        expect(closLe(cloreCommun(vide, vide.communs![0].id, J, 2).communs![0])).toBeNull();
        const clos = cloreCommun(coche(coche(a, 0, 10), 1, 11), id, J, 12);
        expect(ajouterEtape(clos, id, "Trop tard", 13).communs![0].etapes).toHaveLength(2);
    });

    it("settles twice without moving anything", () =>
    {
        const [a, , id] = duo();
        const clos = regler(cloreCommun(coche(coche(a, 0, 10), 1, 11), id, J, 12), J).etat;
        expect(regler(clos, J)).toEqual({ etat: clos, messages: [] });
    });


    it("pays a closing that arrives together with the removal of the project", () =>
    {
        const [a, b0, id] = duo();
        const b = coche(b0, 1, 11);
        const ferme = regler(cloreCommun(recevoir(coche(a, 0, 10), b), id, J, 12), J).etat;
        const retire = recevoir(b, retirerCommun(ferme, id));
        expect(gains(retire)).toEqual([XP.etape, XP.projetClos]);
        // A step added offline meanwhile takes nothing back from a project already gone
        expect(gains(recevoir(retire, ajouterEtape(b0, id, "Arroser", 12)))).toEqual([XP.etape, XP.projetClos]);
    });

    it("leaves a personal line alone when a shared step bears its id", () =>
    {
        const ligne = { id: "l", type: "etape" as const, date: J, heure: "09:00", xp: 15, or: 0, gainEcran: 0,
                        domaine: "forge" as const, projet: "perso", etape: "s" };
        const e: Etat = { ...personne("alice"), entrees: [ligne], projets: [{ id: "perso", titre: "x", domaine: "forge",
            etapes: [{ id: "s", titre: "x", faite: J }] }] };
        const partage = (id: string, faite?: string): ProjetCommun =>
        {
            return { depot: ICI, id, titre: id, domaine: "forge", maj: 1, etapes: [{ id: "s", titre: "s", maj: 1,
                coches: [{ profil: "alice", ...(faite ? { faite } : {}), maj: 1 }] }] };
        };
        for (const id of ["autre", "perso"])
        {
            expect(recevoir(e, { ...e, communs: [partage(id)] }).entrees).toContainEqual(ligne);
        }
        // Same step id in 2 shared projects, one ticked and the other not
        const deux = recevoir(e, { ...e, communs: [partage("a", J), partage("b")] });
        expect(gains(deux)).toEqual([15, XP.etape]);
        expect(regler(deux, J).etat).toBe(deux);
        expect(gains(fusionner(deux, deux))).toEqual([15, XP.etape]);
    });

    it("needs a profile to share a project", () =>
    {
        expect(() => { return creerCommun(etatVide(J), "x", "forge", 1); }).toThrow(/Aucun profil/);
    });
});


describe("shared projects : 2 devices of one person", () =>
{
    // The profile file and the shared file reach the 2nd device in either order
    it("ends with one line for the step, whichever file arrives first", () =>
    {
        const [a] = duo();
        const tel = coche(a, 0, 10);
        const projetDabord = fusionner(recevoir(a, tel), { ...tel, communs: undefined });
        const profilDabord = recevoir(regler(fusionner(a, { ...tel, communs: undefined }), J).etat, tel);
        expect(gains(regler(projetDabord, J).etat)).toEqual([XP.etape]);
        expect(gains(profilDabord)).toEqual([XP.etape]);
    });


    it("keeps the line while its tick hasn't arrived, and writes it when only the tick did", () =>
    {
        const [a] = duo();
        const tel = coche(a, 0, 10);
        const sansCoche = regler(fusionner(a, { ...tel, communs: undefined }), J).etat;
        expect(gains(sansCoche)).toEqual([XP.etape]);
        expect(sansCoche.supprimes).toEqual([]);
        expect(gains(recevoir(a, tel))).toEqual([XP.etape]);
    });


    it("dates the line of a step ticked again like its new tick", () =>
    {
        const [a, , id] = duo();
        const tel = coche(a, 0, 10);
        const pc = recevoir(a, tel);
        const refaite = cocher(decoche(tel, 0, 20), id, tel.communs![0].etapes[0].id, "2026-12-07", 30, jamais).etat;
        for (const e of [fusionner(refaite, pc), fusionner(pc, refaite)])
        {
            const lignes = regler(e, "2026-12-07").etat.entrees.filter((x) => { return x.type === "etape"; });
            expect(lignes.map((x) => { return x.date; })).toEqual(["2026-12-07"]);
        }
    });

    it("keeps a step unticked while another repository was in use", () =>
    {
        const [a, , id] = duo();
        const ailleurs = reglee(coche(a, 0, 10), "compte/autre");
        const sans = decocher({ ...ailleurs, entrees: [] }, id, a.communs![0].etapes[0].id, 20);
        expect(gains(regler(reglee(sans), J).etat)).toEqual([]);
    });

    it("takes the line back on both once the step is unticked on one", () =>
    {
        const [a] = duo();
        const tel = coche(a, 0, 10);
        const pc = regler(fusionner(a, tel), J).etat;
        const apres = decoche(tel, 0, 20);
        expect(gains(regler(fusionner(pc, apres), J).etat)).toEqual([]);
        expect(gains(regler(fusionner(apres, pc), J).etat)).toEqual([]);
    });
});


describe("shared projects : merge", () =>
{
    // Deterministic draw (mulberry32), a failing run can be replayed
    function tirage(graine: number): () => number
    {
        let a = graine;
        return () =>
        {
            a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }


    function gesteAuHasard(e: Etat, h: () => number): Etat
    {
        const p = e.communs![Math.floor(h() * e.communs!.length)];
        const etape = p.etapes[Math.floor(h() * p.etapes.length)]?.id ?? "";
        // Few distinct instants, ties are the hard case
        const t = Math.floor(h() * 4);
        const gestes = [
            () => { return cocher(e, p.id, etape, J, t, jamais).etat; },
            () => { return cocher(e, p.id, etape, J, t, jamais).etat; },
            () => { return decocher(e, p.id, etape, t); },
            () => { return ajouterEtape(e, p.id, `étape ${h()}`, t); },
            () => { return renommerCommun(e, p.id, `projet ${h()}`, t); },
            () => { return renommerEtape(e, p.id, etape, `étape ${h()}`, t); },
            () => { return cloreCommun(e, p.id, J, t); },
            () => { return rouvrirCommun(e, p.id, t); },
            () => { return h() < 0.2 ? retirerEtape(e, p.id, etape) : e; },
            () => { return h() < 0.05 ? retirerCommun(e, p.id) : e; },
        ];
        return regler(gestes[Math.floor(h() * gestes.length)](), J).etat;
    }

    it("converges whatever the order of the merges, and pays what each one ticked", () =>
    {
        for (let graine = 1; graine <= 40; graine++)
        {
            const h = tirage(graine);
            const [a, b] = duo();
            const chez = [a, b, recevoir(personne("carole"), a)];
            for (let i = 0; i < 25; i++)
            {
                const k = Math.floor(h() * 3);
                chez[k] = h() < 0.2 ? recevoir(chez[k], chez[Math.floor(h() * 3)]) : gesteAuHasard(chez[k], h);
            }
            const [x, y, z] = chez.map((e) => { return e.communs!; });
            const texte = (p: ProjetCommun[]) => { return JSON.stringify(p); };
            const tout = fusionCommuns(fusionCommuns(x, y), z);
            expect(texte(fusionCommuns(x, fusionCommuns(y, z))), `graine ${graine}`).toBe(texte(tout));
            expect(texte(fusionCommuns(fusionCommuns(z, y), x)), `graine ${graine}`).toBe(texte(tout));
            expect(texte(fusionCommuns(tout, y)), `graine ${graine}`).toBe(texte(tout));
            // Read back from it's file, not a byte moves
            expect(texte(communsLus(JSON.parse(texte(tout)))), `graine ${graine}`).toBe(texte(tout));
            for (const e of chez)
            {
                const fin = recevoir({ ...e, communs: tout });
                for (const p of communsVisibles(fin))
                {
                    const siennes = p.etapes.filter((s) => { return auteurs(s).includes(e.profil!); }).length;
                    const lignes = fin.entrees.filter((l) => { return l.type === "etape" && l.projet === p.id; });
                    const primes = fin.entrees.filter((l) => { return l.type === "bonus" &&
                                                              l.cle === `commun:${p.id}`; });
                    expect(lignes, `graine ${graine}`).toHaveLength(siennes);
                    expect(primes, `graine ${graine}`).toHaveLength(closLe(p) && siennes ? 1 : 0);
                }
            }
        }
    });


    it("lets an edit win over the copy it was made on, even from a clock running late", () =>
    {
        let [a, b, id] = duo();
        a = renommerCommun(a, id, "Horloge en avance", 9_000_000);
        b = renommerCommun(recevoir(b, a), id, "Corrigé", 50);
        expect(recevoir(a, b).communs![0].titre).toBe("Corrigé");
    });


    it("sorts a project only one side knows", () =>
    {
        const etape = (id: string) => { return { id, titre: id, maj: 1, coches: [] }; };
        const p: ProjetCommun = { depot: ICI, id: "p", titre: "p", domaine: "forge", maj: 1, etapes: [etape("b"),
            etape("a")] };
        expect(fusionCommuns([p], [])[0].etapes.map((e) => { return e.id; })).toEqual(["a", "b"]);
        expect(JSON.stringify(fusionCommuns([p], []))).toBe(JSON.stringify(fusionCommuns([p], [p])));
    });


    it("never brings a removed project back", () =>
    {
        const [a, b, id] = duo();
        const apres = recevoir(renommerCommun(a, id, "Encore là", 999), retirerCommun(b, id));
        expect(communsVisibles(apres)).toEqual([]);
    });
});


describe("shared projects : storage and profile file", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });


    it("comes back from an exported backup, even on a fresh browser", () =>
    {
        const [a] = duo();
        const brut = JSON.stringify({ ...a, sync: undefined });
        const neuf = importerSauvegarde(etatVide(J), etatDepuis(brut, J));
        expect(neuf.communs).toEqual(a.communs);
        expect(communsVisibles(neuf)).toEqual([]);
        expect(communsVisibles(reglee(neuf))).toEqual(a.communs);
    });


    it("drops an id that would leave the folder and a tick without a valid name", () =>
    {
        const bon = { id: "p1", titre: "ok", domaine: "forge", maj: 1, etapes: [{ id: "e1", titre: "s", maj: 1e300,
            coches: [{ profil: "../x", faite: J, maj: 1 }, { profil: "bob", faite: "2026-02-31", maj: 2 }] }] };
        const lus = communsLus([bon, { ...bon, id: "../p2" }, { ...bon, id: 4 }, null, "x"], ICI);
        expect(lus.map((p) => { return p.id; })).toEqual(["p1"]);
        expect(lus[0].etapes[0].coches).toEqual([{ profil: "bob", maj: 2 }]);
        expect(lus[0].etapes[0].maj).toBe(0);
    });

    it("stays out of the pushed profile and survives the sync", async () =>
    {
        const g = depot();
        const [a, , id] = duo();
        const r = await synchroniser(reglee(a));
        expect(g.fichiers.get("data/saga/alice.json")).not.toContain("Potager");
        expect(g.fichiers.get(`data/saga/communs/${id}.json`)).toContain("Potager");
        expect(g.fichiers.get(`data/saga/communs/${id}.json`)).not.toContain("compte/donnees");
        expect(r.etat.communs).toEqual(a.communs);
        // Slipped by hand into a profile file, a shared project stays there
        g.fichiers.set("data/saga/bob.json", JSON.stringify({ ...etatVide(J), communs: [{ ...a.communs![0],
            id: "x" }] }));
        const bob = (await synchroniser(personne("bob"))).etat;
        expect(bob.communs!.map((p) => { return p.id; })).toEqual([id]);
    });
});


function reglee(e: Etat, nom = "compte/donnees"): Etat
{
    return { ...e, sync: { jeton: "jeton-de-test", depot: nom, branche: "main", profil: e.profil,
                           cheminEtat: `data/saga/${e.profil}.json`, cheminCsv: "" } };
}

// A private repository shared by several devices : real git hashes, a write on a stale one refused
// avant runs right before each write, the moment someone else slips in
// XXX : only conflicts are driven, a request lost between 2 projects isn't tested
function depot(avant: (chemin: string) => void = () => {})
{
    const fichiers = new Map<string, string>();
    const appels: string[] = [];
    const enB64 = (t: string) => { return btoa(String.fromCharCode(...new TextEncoder().encode(t))); };
    const deB64 = (b: string) =>  
    {
        return new TextDecoder().decode(Uint8Array.from(atob(b), (c) => { return c.charCodeAt(0); }));
    };
    vi.stubGlobal("fetch", async (adresse: string, init?: RequestInit) =>
    {
        const json = (x: unknown, status = 200) => { return new Response(JSON.stringify(x), { status }); };
        const [, , , , , ...reste] = new URL(adresse).pathname.split("/");
        const chemin = reste.join("/");
        appels.push(`${init?.method ?? "GET"} ${chemin}`);
        if (!chemin)
        {
            return json({ private: true });
        }
        if (init?.method === "PUT")
        {
            avant(chemin);
            const corps = JSON.parse(String(init.body));
            const ici = fichiers.get(chemin);
            if (ici !== undefined && corps.sha !== await empreinte(ici))
            {
                return json({ message: "conflit" }, corps.sha ? 409 : 422);
            }
            fichiers.set(chemin, deB64(corps.content));
            return json({});
        }
        const f = fichiers.get(chemin);
        if (f !== undefined)
        {
            return json({ type: "file", sha: await empreinte(f), encoding: "base64", content: enB64(f) });
        }
        const dedans = [...fichiers].filter(([c]) => { return c.startsWith(`${chemin}/`); });
        const liste = await Promise.all(dedans.map(async ([c, t]) =>
        {
            return { type: "file", name: c.slice(chemin.length + 1), sha: await empreinte(t) };
        }));
        return liste.length ? json(liste) : json({}, 404);
    });
    return { fichiers, appels };
}


async function synchro(e: Etat): Promise<Etat>
{
    return regler((await synchroniser(e)).etat, J).etat;
}


describe("shared projects : sync", () =>
{
    afterEach(() => { vi.unstubAllGlobals(); });


    it("carries a project from one person to the other and back, then stops reading and writing it", async () =>
    {
        const g = depot();
        const [a0, , id] = duo();
        let a = await synchro(reglee(a0));
        let b = await synchro(reglee(personne("bob")));
        a = await synchro(coche(a, 0, 10));
        b = await synchro(regler(cloreCommun(coche(await synchro(b), 1, 11), id, J, 12), J).etat);
        a = await synchro(a);
        expect([gains(a), gains(b)]).toEqual([[XP.etape, XP.projetClos], [XP.etape, XP.projetClos]]);
        expect(a.communs).toEqual(b.communs);
        await synchro(a);
        g.appels.length = 0;
        await synchro(b);
        expect(g.appels.filter((x) => { return x.includes(`${id}.json`); })).toEqual([]);
    });


    it("hashes a file the way git does", async () =>
    {
        expect(await empreinte("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
        // Length in bytes, not in characters
        expect(await empreinte("é\n")).toBe("c6003325155f475bd7c87731607525dce73be9cf");
    });

    it("starts over from what someone else wrote in between", async () =>
    {
        const [a, b, id] = duo();
        const chemin = `data/saga/communs/${id}.json`;
        let glisse = true;
        const g = depot((c) =>
        {
            if (c === chemin && glisse)
            {
                glisse = false;
                g.fichiers.set(chemin, fichierCommun(coche(b, 1, 11).communs![0]));
            }
        });
        const fin = await synchro(reglee(coche(a, 0, 10)));
        expect(fin.communs![0].etapes.map(auteurs)).toEqual([["alice"], ["bob"]]);
        expect(g.fichiers.get(chemin)).toBe(fichierCommun(fin.communs![0]));
    });

    it("gives up after a few conflicts in a row", async () =>
    {
        const [a, , id] = duo();
        const chemin = `data/saga/communs/${id}.json`;
        let n = 0;
        const g = depot((c) =>
        {
            if (c === chemin)
            {
                g.fichiers.set(chemin, fichierCommun({ ...a.communs![0], titre: `v${n}`, maj: 100 + n++ }));
            }
        });
        g.fichiers.set(chemin, fichierCommun(a.communs![0]));
        // A removal always leaves something to write
        await expect(synchroniser(reglee(retirerCommun(a, id)))).rejects.toThrow(/Écriture de/);
        expect(n).toBe(4);
    });

    it("leaves a damaged or newer file as it is, and syncs the rest", async () =>
    {
        const g = depot();
        const [a, , id] = duo();
        const futur = JSON.stringify({ ...a.communs![0], version: 2 });
        g.fichiers.set("data/saga/communs/casse.json", "{");
        g.fichiers.set(`data/saga/communs/${id}.json`, futur);
        const r = await synchroniser(reglee(a));
        expect(g.fichiers.get("data/saga/communs/casse.json")).toBe("{");
        expect(g.fichiers.get(`data/saga/communs/${id}.json`)).toBe(futur);
        expect(r.resume).toMatch(/illisible.*casse/);
        expect(r.etat.communs).toEqual(a.communs);
        expect(g.fichiers.has("data/saga/alice.json")).toBe(true);
    });


    it("never takes a project to another repository, and loses none on the way there and back", async () =>
    {
        // Never synced with the 1st repository, the case where nothing but the project says where it belongs
        const [a, , id] = duo();
        const g = depot();
        const neuf = creerCommun(reglee(a, "compte/autre"), "Ailleurs", "forge", 5);
        expect(communsVisibles(neuf).map((p) => { return p.titre; })).toEqual(["Ailleurs"]);
        const apres = (await synchroniser(neuf)).etat;
        const textes = [...g.fichiers.values()].join();
        expect(textes).toContain("Ailleurs");
        expect(textes).not.toContain("Potager");
        const retour = depot();
        await synchroniser(reglee(apres, "Compte/Donnees"));
        expect([...retour.fichiers.keys()]).toEqual(["data/saga/alice.json", `data/saga/communs/${id}.json`]);
    });

    it.each([MAJ_MAX, MAJ_MAX + 1, 8.64e15])("settles on one file after an edit over the edit time %d", async (maj) =>
    {
        const g = depot();
        const chemin = "data/saga/communs/p.json";
        g.fichiers.set(chemin, JSON.stringify({ version: 1, id: "p", titre: "B", domaine: "forge", maj, etapes: [] }));
        let a = await synchro(personne("alice"));
        let b = await synchro(personne("bob"));
        a = await synchro(renommerCommun(a, "p", "A", 100));
        b = await synchro(b);
        g.appels.length = 0;
        await synchro(a);
        await synchro(b);
        expect(g.appels.filter((x) => { return x === `PUT ${chemin}`; })).toEqual([]);
        expect(b.communs![0].titre).toBe("A");
    });


    it("never writes a project removed before its first sync", async () =>
    {
        const g = depot();
        const [a, , id] = duo();
        await synchro(reglee(retirerCommun(a, id)));
        expect([...g.fichiers.keys()]).toEqual(["data/saga/alice.json"]);
        expect(g.appels.filter((x) => { return x.includes(id); })).toEqual([]);
    });
});
