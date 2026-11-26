// A component that redraws whenever one of the module-level stores tells its listeners
import { useEffect, useState } from "preact/hooks";

export function useAbonnement(abonnes: Set<() => void>)
{
    const [, maj] = useState(0);
    useEffect(() =>
    {
        const f = () => { maj((n) => { return n + 1; }); }; 
        abonnes.add(f);
        return () => { abonnes.delete(f); };
    }, [abonnes]);
}
