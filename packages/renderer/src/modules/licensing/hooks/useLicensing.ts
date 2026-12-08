
import { useState, useEffect, useCallback } from 'react';
import { licensingService } from '@/services/licensing/LicensingService';
import { useStore } from '@/core/store';
import { License, LicenseRequest } from '@/services/licensing/types';
import { useToast } from '@/core/context/ToastContext';
import { logger } from '@/utils/logger';

/**
 * useLicensing Hook
 *
 * Provides reactive data for the Licensing module.
 * Subscribes to active licenses and pending requests in real-time.
 *
 * @status BETA_READY
 */
export function useLicensing() {
  const [licenses, setLicenses] = useState<License[]>([]);
  const [requests, setRequests] = useState<LicenseRequest[]>([]);
  const [licensesLoaded, setLicensesLoaded] = useState(false);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [licensesError, setLicensesError] = useState<string | null>(null);
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const error = requestsError ?? licensesError;

  // The rules allow reading only documents whose userId is the signed-in uid.
  // The profile is the wrong source: until it loads it is the default profile
  // with id 'pending', and a query for 'pending' is denied (ISSUE-1799).
  const userId = useStore(state => state.user?.uid);
  const toast = useToast();

  const isLoading = (!!userId && (!licensesLoaded || !requestsLoaded)) || isActionLoading;

  // Subscribe to data. The live subscriptions are the only reads: the old
  // one-off "seeding" fetch wrote nothing, needed an index the project did not
  // have, and logged a failure on every open.
  useEffect(() => {
    if (!userId) return;

    let isMounted = true;
    const unsubscribeLicenses = licensingService.subscribeToActiveLicenses((data) => {
      if (!isMounted) return;
      setLicenses(data);
      setLicensesLoaded(true);
      setLicensesError(null);
    }, userId, (err) => {
      logger.error('[useLicensing] License Subscription Error:', err);
      if (!isMounted) return;
      setLicensesError("Your licenses couldn't be loaded.");
      // Don't hang the screen if one stream fails.
      setLicensesLoaded(true);
    });

    const unsubscribeRequests = licensingService.subscribeToPendingRequests((data) => {
      if (!isMounted) return;
      setRequests(data);
      setRequestsLoaded(true);
      setRequestsError(null);
    }, userId, (err) => {
      logger.error('[useLicensing] Request Subscription Error:', err);
      if (!isMounted) return;
      setRequestsError("Your pending clearances couldn't be loaded.");
      setRequestsLoaded(true);
    });

    return () => {
      isMounted = false;
      unsubscribeLicenses();
      unsubscribeRequests();
    };
  }, [userId, reloadKey]);

  const retry = useCallback(() => {
    setLicensesError(null);
    setRequestsError(null);
    setLicensesLoaded(false);
    setRequestsLoaded(false);
    setReloadKey((key) => key + 1);
  }, []);

  const initiateDrafting = useCallback(async (request: LicenseRequest) => {
    // Validate state before proceeding (Beta Reliability)
    if (request.id && !['checking', 'pending_approval', 'negotiating'].includes(request.status)) {
      toast.error(`Cannot draft agreement for request in '${request.status}' status.`);
      return;
    }

    try {
      // Trigger transition to negotiating status (does not generate draft)
      await toast.promise(
        licensingService.updateRequestStatus(request.id!, 'negotiating'),
        {
          loading: 'Moving to negotiation...',
          success: 'Request status updated to Negotiating. Draft generation requires separate licensing contract step.',
          error: 'Failed to update request status.'
        }
      );
    } catch (error: unknown) {
      logger.error("Failed to initiate drafting:", error);
    }
  }, [toast]);

  // ISSUE-1276: this was `licenses.length * 12500` — a flat invented constant per
  // license, displayed as a real dollar figure. `License` carries no fee at all
  // unless the deal terms have been recorded, so the honest answer when none do is
  // "unknown" (null), not a synthesized number. Sums only licenses with real fees.
  const licensesWithFee = licenses.filter(l => typeof l.feeUsd === 'number' && Number.isFinite(l.feeUsd));
  const projectedValue = licensesWithFee.length > 0
    ? licensesWithFee.reduce((sum, l) => sum + (l.feeUsd as number), 0)
    : null;

  return {
    licenses,
    requests,
    projectedValue,
    loading: isLoading,
    error,
    licensesError,
    requestsError,
    retry,
    initiateDrafting,
  };
}
