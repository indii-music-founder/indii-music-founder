/**
 * Shown with every legal draft or review. The term "AI" is kept on purpose: a disclosure that a person is
 * dealing with an automated system has to be clear and conspicuous (Cal. Bus. & Prof. Code § 17941(b);
 * EU AI Act art. 50(1), (5)), and the owner approved it for legal text on 2026-11-30.
 */
export const LEGAL_OUTPUT_DISCLOSURE =
    'This was produced by an AI system, not a lawyer. indii is not a law firm. This is general information, not legal advice, and it does not create an attorney-client relationship. '
    + 'Laws differ by place and change over time. Have a licensed attorney in your jurisdiction review it before you sign, send, or rely on it.';

/** A draft binds nobody until the parties agree to it. Kept outside the contract text so it never weakens a signed copy. */
export const CONTRACT_DRAFT_STATUS =
    'Draft for review. It is not binding until every party with authority to sign has agreed to its final terms and signed it.';
