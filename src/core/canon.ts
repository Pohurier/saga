// Tie-breaking shared by every merge : 2 devices holding different copies pick the same one

// JSON with the keys sorted at every level : a record typed in a form and the same record read
// back from the file differ only by key order, they must count as one copy
function cle(x: unknown): string
{
    return JSON.stringify(x, (_, v: unknown) =>
    {
        if (!v || typeof v !== "object" || Array.isArray(v))
        {
            return v;
        }
        return Object.fromEntries(Object.entries(v).sort(([a], [b]) => { return a < b ? -1 : a > b ? 1 : 0; }));
    });
}


export function parCle(x: unknown, y: unknown): number 
{
    const a = cle(x);
    const b = cle(y);
    return a < b ? -1 : a > b ? 1 : 0;
}

// Of 2 different copies, the same one whichever device merges : the smaller JSON. Every tie
// of the merge go through it and fusionner(a, b) writes the file of fusionner(b, a)
export function canon<T>(x: T, y: T): T
{
    return parCle(x, y) <= 0 ? x : y;
}
