import { httpsCallable } from 'firebase/functions';
import { functions } from '@/services/firebase';
import type { Itinerary, NearbyPlace } from '@/modules/touring/types';

/**
 * Requests a route itinerary draft from `generateItinerary` using user-entered waypoints and dates.
 */
export async function compileTourRouteDraft(payload: {
    locations: string[];
    dates: { start: string; end: string };
}): Promise<unknown> {
    const compileRouteDraft = httpsCallable(functions, 'generateItinerary');
    const response = await compileRouteDraft(payload);
    return response.data;
}

/**
 * Checks itinerary schedule logistics via `checkLogistics`.
 */
export async function checkTourLogisticsSchedule(itinerary: Itinerary): Promise<unknown> {
    const checkSchedule = httpsCallable(functions, 'checkLogistics');
    const response = await checkSchedule({ itinerary });
    return response.data;
}

/**
 * Searches for nearby places of `placeType` near `location` via `findPlaces`.
 */
export async function findNearbyTourPlaces(
    location: string,
    placeType: string,
): Promise<NearbyPlace[]> {
    const findPlaces = httpsCallable(functions, 'findPlaces');
    const response = await findPlaces({ location, type: placeType });
    const result = response.data as { places: NearbyPlace[] };
    return result.places;
}
