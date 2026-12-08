import { useState, useMemo, useEffect, useRef } from 'react';
import { useStore } from '@/core/store'; // Access global store for userProfile
import { useShallow } from 'zustand/react/shallow';
import { PublicistService } from '@/services/publicist/PublicistService';
import { Campaign, Contact, PublicistStats } from '@/modules/publicist/types';
import { safeUnsubscribe } from '@/utils/safeUnsubscribe';

export const usePublicist = () => {
    const { userProfile, authUid } = useStore(useShallow(state => ({
        userProfile: state.userProfile,
        authUid: state.user?.uid,
    })));
    const [activeTab, setActiveTab] = useState<'campaigns' | 'contacts' | 'superfans'>('campaigns');
    const [searchQuery, setSearchQuery] = useState('');
    const [filterType, setFilterType] = useState<'all' | 'Live' | 'Draft' | 'Scheduled'>('all');

    // Data Loading State — loading is derived from whether campaigns have been received
    const [campaigns, setCampaigns] = useState<Campaign[]>([]);
    const [contacts, setContacts] = useState<Contact[]>([]);
    const [hasReceivedData, setHasReceivedData] = useState(false);
    const [campaignsError, setCampaignsError] = useState<string | null>(null);
    const [contactsError, setContactsError] = useState<string | null>(null);
    const [reloadKey, setReloadKey] = useState(0);
    const error = campaignsError ?? contactsError;

    // Mounted guard to prevent state updates on unmounted component (Firestore b815 crash fix)
    const isMountedRef = useRef(true);
    useEffect(() => {
        isMountedRef.current = true;
        return () => { isMountedRef.current = false; };
    }, []);

    // The rules only let a user read documents whose userId is their own auth uid.
    // The profile is the wrong source: before it loads it is the default profile
    // (id 'pending'), and a query for 'pending' is denied (ISSUE-1798).
    const userId = authUid;
    const loading = !!userId && !hasReceivedData && !error;

    // Initial Data Fetch
    useEffect(() => {
        if (!userId) return;

        // Subscribe to live data
        const unsubCampaigns = PublicistService.subscribeToCampaigns(
            userId,
            (data) => {
                if (!isMountedRef.current) return;
                setCampaigns(data);
                setHasReceivedData(true);
                setCampaignsError(null);
            },
            (err) => {
                if (!isMountedRef.current) return;
                if (err) setCampaignsError("Your campaigns couldn't be loaded.");
            }
        );
        const unsubContacts = PublicistService.subscribeToContacts(
            userId,
            (data) => {
                if (!isMountedRef.current) return;
                setContacts(data);
                setContactsError(null);
            },
            (err) => {
                if (!isMountedRef.current) return;
                if (err) setContactsError("Your media contacts couldn't be loaded.");
            }
        );

        return () => {
            safeUnsubscribe(unsubCampaigns);
            safeUnsubscribe(unsubContacts);
        };
    }, [userId, reloadKey]);

    const retry = () => {
        setCampaignsError(null);
        setContactsError(null);
        setReloadKey((key) => key + 1);
    };

    const filteredCampaigns = useMemo(() => {
        return campaigns.filter(c => {
            const matchesSearch = c.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
                c.artist.toLowerCase().includes(searchQuery.toLowerCase());
            const matchesFilter = filterType === 'all' || c.status === filterType;
            return matchesSearch && matchesFilter;
        });
    }, [campaigns, searchQuery, filterType]);

    const filteredContacts = useMemo(() => {
        return contacts.filter(c => {
            return c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                c.outlet.toLowerCase().includes(searchQuery.toLowerCase());
        });
    }, [contacts, searchQuery]);

    const stats: PublicistStats = useMemo(() => {
        return PublicistService.calculateStats(campaigns, contacts);
    }, [campaigns, contacts]);

    return {
        campaigns: filteredCampaigns,
        contacts: filteredContacts,
        stats,
        activeTab,
        setActiveTab,
        searchQuery,
        setSearchQuery,
        filterType,
        setFilterType,
        loading,
        error,
        retry,
        userProfile // Expose for creating campaigns
    };
};
