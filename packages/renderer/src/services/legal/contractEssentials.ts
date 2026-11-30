/**
 * Mechanical check for parts a music contract normally needs before signing. It finds wording; it does
 * not decide whether a contract is enforceable. Only a licensed attorney can.
 */
export interface ContractEssentialsResult {
    missing: string[];
    placeholders: string[];
    /** Found in the text itself, not assumed because the draft was asked for them. */
    found: { auditRights: boolean; reversion: boolean; arbitration: boolean };
}

export function checkContractEssentials(content: string, partyNames: string[]): ContractEssentialsResult {
    const text = content.toLowerCase();
    const has = (pattern: RegExp) => pattern.test(content);
    const missing = partyNames
        .filter((name) => name.trim() && !text.includes(name.trim().toLowerCase()))
        .map((name) => `Party named in the contract: ${name.trim()}`);

    const required: Array<[boolean, string]> = [
        [has(/effective date|entered into (?:as of|on)|dated as of/i), 'Effective date'],
        [has(/compensat|royalt|consideration|fee\b|payment/i), 'Payment or other consideration'],
        [has(/\bterm\b|duration/i), 'Term or duration'],
        [has(/terminat/i), 'Termination'],
        [has(/govern(?:ed|ing)[^.\n]{0,60}law|governing law/i), 'Governing law'],
        [has(/entire agreement|integration/i), 'Entire agreement clause'],
        [has(/in writing[^.\n]{0,80}signed|signed[^.\n]{0,80}writing|written (?:amendment|instrument)/i), 'Changes only by signed writing'],
        [has(/signature|signed by|^\s*by:|\/s\//im), 'Signature blocks'],
        [has(/electronic(?:ally)? sign|electronic signature/i), 'Electronic signature clause'],
    ];
    for (const [present, label] of required) if (!present) missing.push(label);

    if (has(/digital replica|voice clon|synthetic (?:voice|performance)|voice model/i)) {
        if (!has(/intended use|specific(?:ally)? describ|following use/i)) missing.push('Specific description of each intended digital replica use');
        if (!has(/legal counsel|attorney|labor (?:union|organization)|collective bargaining/i)) missing.push('Statement that counsel or a union represented the performer on digital replica terms');
    }
    return {
        missing,
        placeholders: Array.from(new Set(content.match(/\[[A-Z][A-Z0-9 ,;:/'-]+\]/g) ?? [])),
        found: {
            auditRights: has(/\baudit|inspect[^.\n]{0,40}books/i),
            reversion: has(/\brevert|reversion/i),
            arbitration: has(/arbitrat/i),
        },
    };
}

/** Instructions shared by every contract drafting prompt. */
export const CONTRACT_DRAFTING_RULES = `
Drafting rules:
- Use only facts given to you. Put any missing fact in capitals inside square brackets, for example [PAYMENT AMOUNT]. Never invent a name, date, amount, statute, case, or address.
- Identify each party by full legal name and capacity, and state the effective date, consideration, term, and territory.
- Define each right granted narrowly and reserve all other rights to the creator. A transfer of copyright ownership or an exclusive license must be in a writing signed by the owner of the rights conveyed.
- Include termination, notice, severability, entire agreement, no waiver, and amendment only by a writing signed by every party.
- Include this clause: "This Agreement may be signed in counterparts and by electronic signature, each of which has the same effect as an original."
- No AI training, voice clone, digital replica, or synthetic performance right is granted unless the user asked for one. If asked, describe each intended use specifically, state the term, territory, pay, revocation, and deletion duties, and add a separate initialed section in which the performer confirms that their own legal counsel, or a labor union whose collective bargaining agreement expressly addresses digital replicas, represented them on those terms.
- End with a signature block for every party: signature, printed legal name, title or capacity, and date. Do not sign for anyone.
- Do not state that the contract is enforceable, bulletproof, or reviewed by an attorney.`;
