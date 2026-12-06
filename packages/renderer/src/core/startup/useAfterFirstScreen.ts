import { useEffect, useState } from 'react';
import { afterFirstScreen } from '@/core/startup/firstScreen';

/** False until the first screen is up and the browser is idle; true from then on. */
export function useAfterFirstScreen(): boolean {
    const [ready, setReady] = useState(false);
    useEffect(() => afterFirstScreen(() => setReady(true)), []);
    return ready;
}
