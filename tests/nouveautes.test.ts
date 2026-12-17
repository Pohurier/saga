import { describe, expect, it } from "vitest";
import { etatVide } from "../src/core/etat";
import { NOUVEAUTES, nouveautesAMontrer, type Version } from "../src/core/nouveautes";

const LISTE: Version[] = [
    { id: "2027-02-01", lignes: ["b"] },
    { id: "2026-12-17", lignes: ["a"] },
];


describe("what's new sheet", () =>
{
    it("shows the releases a device hasn't seen, never to a state born after them", () =>
    {
        const ancien = etatVide("2026-11-30");
        expect(nouveautesAMontrer(ancien, null, LISTE).map((v) => { return v.id; })).toEqual(["2027-02-01",
            "2026-12-17"]);
        expect(nouveautesAMontrer(ancien, "2026-12-17", LISTE).map((v) => { return v.id; })).toEqual(["2027-02-01"]);
        expect(nouveautesAMontrer(ancien, "2027-02-01", LISTE)).toEqual([]);
        // Installed on the day of a release : it starts on the app as it is
        expect(nouveautesAMontrer(etatVide("2026-12-17"), null, LISTE).map((v) => { return v.id; }))
            .toEqual(["2027-02-01"]);
        expect(nouveautesAMontrer(etatVide("2027-03-01"), null, LISTE)).toEqual([]);
    });

    it("keeps its releases newest first and each line short enough for one phone glance", () =>
    {
        const ids = NOUVEAUTES.map((v) => { return v.id; });
        expect(ids).toEqual([...ids].sort().reverse());
        for (const v of NOUVEAUTES)
        {
            for (const l of v.lignes)
            {
                expect(l.length).toBeLessThanOrEqual(100);
            }
        }
    });
});
