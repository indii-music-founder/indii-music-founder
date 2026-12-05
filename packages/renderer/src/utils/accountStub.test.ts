import { describe, expect, it } from 'vitest';
import { isAccountStub } from '@/utils/accountStub';

describe('isAccountStub', () => {
    it('recognises the documents sign-up and sign-in write before a profile exists', () => {
        expect(isAccountStub({ uid: 'u', email: 'a@b.c', displayName: '', termsAcceptance: {}, createdAt: 1, updatedAt: 1 })).toBe(true);
        expect(isAccountStub({ id: 'u', uid: 'u', email: 'a@b.c', displayName: null, photoURL: null, createdAt: 1, lastLogin: 1 })).toBe(true);
        expect(isAccountStub({})).toBe(true);
    });

    it('treats any profile field as a stored profile', () => {
        expect(isAccountStub({ uid: 'u', email: 'a@b.c', careerStage: '' })).toBe(false);
        expect(isAccountStub({ uid: 'u', homeModule: 'collaborations' })).toBe(false);
        expect(isAccountStub({ uid: 'u', brandKit: {} })).toBe(false);
    });
});
