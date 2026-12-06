import { useState } from 'react';

/**
 * True from the first render in which `isOpen` is true, and from then on.
 *
 * For a dialog or drawer that is loaded on demand: mount it only once it has
 * been opened, then keep it mounted so that closing it still plays its exit
 * transition and reopening it is instant.
 */
export function useOpenedOnce(isOpen: boolean): boolean {
    const [opened, setOpened] = useState(isOpen);
    if (isOpen && !opened) setOpened(true);
    return opened || isOpen;
}
