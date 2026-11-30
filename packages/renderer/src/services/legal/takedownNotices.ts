/**
 * Takedown notice text. Each builder follows the statute it cites, element by element.
 * Sources and review status: docs/legal/COUNSEL_REVIEW_2026-11-30.md.
 *
 * A value the sender has not supplied stays a visible [PLACEHOLDER]; nothing is assumed on their behalf.
 */

/** Official directory where a service provider registers its designated agent. */
export const DMCA_AGENT_DIRECTORY_URL = 'https://dmca.copyright.gov/osp/';

export type SignerCapacity = 'owner' | 'agent';

export interface NoticeSender {
    /** Owner of the right, or the person depicted. */
    ownerName?: string;
    /** Person signing. Defaults to nobody: a signature is never filled in for the sender. */
    signature?: string;
    capacity?: SignerCapacity;
    address?: string;
    phone?: string;
    email?: string;
    date?: string;
}

const or = (value: string | undefined, placeholder: string) => value?.trim() || `[${placeholder}]`;

function contactLines(sender: NoticeSender): string[] {
    return [
        `Name: ${or(sender.ownerName, 'FULL LEGAL NAME')}`,
        `Address: ${or(sender.address, 'MAILING ADDRESS')}`,
        `Telephone: ${or(sender.phone, 'TELEPHONE NUMBER')}`,
        `Email: ${or(sender.email, 'EMAIL ADDRESS')}`,
    ];
}

function signatureLines(sender: NoticeSender): string[] {
    const signature = sender.signature?.trim();
    return [
        `Signature: ${signature ? `/s/ ${signature}` : '[SIGNATURE OF THE SENDER]'}`,
        `Capacity: ${sender.capacity === 'owner' ? 'Owner' : sender.capacity === 'agent' ? 'Authorized agent of the owner' : '[OWNER OR AUTHORIZED AGENT]'}`,
        `Date: ${or(sender.date, 'DATE SIGNED')}`,
    ];
}

export type CopyrightWorkType = 'sound recording' | 'musical composition' | 'sound recording and musical composition' | 'other work';

export interface DmcaNoticeInput extends NoticeSender {
    platform?: string;
    workTitle?: string;
    workType?: CopyrightWorkType;
    identifier?: string;
    infringingUrl?: string;
    infringingDescription?: string;
}

/** 17 U.S.C. § 512(c)(3)(A)(i)–(vi). */
export function buildDmcaNotice(input: DmcaNoticeInput): string {
    return [
        'NOTICE OF CLAIMED INFRINGEMENT',
        '17 U.S.C. § 512(c)(3)',
        '',
        `To: Designated agent, ${or(input.platform, 'SERVICE PROVIDER')}`,
        '',
        '1. Copyrighted work',
        `Title: ${or(input.workTitle, 'TITLE OF THE COPYRIGHTED WORK')}`,
        `Type: ${or(input.workType, 'SOUND RECORDING, MUSICAL COMPOSITION, OR OTHER WORK')}`,
        ...(input.identifier?.trim() ? [`Identifier: ${input.identifier.trim()}`] : []),
        '',
        '2. Material claimed to be infringing, to be removed or disabled',
        `Location: ${or(input.infringingUrl, 'EXACT URL OF THE MATERIAL')}`,
        ...(input.infringingDescription?.trim() ? [`Description: ${input.infringingDescription.trim()}`] : []),
        '',
        '3. Complaining party',
        ...contactLines(input),
        '',
        '4. Statements',
        'I have a good faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.',
        'The information in this notification is accurate. Under penalty of perjury, I state that I am authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.',
        '',
        '5. Signature',
        ...signatureLines(input),
    ].join('\n');
}

export interface IntimateImageNoticeInput extends NoticeSender {
    platform?: string;
    url?: string;
    details?: string;
}

/** 47 U.S.C. § 223a(a)(1)(B). The platform has 48 hours after a valid request: § 223a(a)(3). */
export function buildIntimateImageRemovalRequest(input: IntimateImageNoticeInput): string {
    return [
        'REQUEST FOR REMOVAL OF A NONCONSENSUAL INTIMATE VISUAL DEPICTION',
        'TAKE IT DOWN Act, 47 U.S.C. § 223a',
        '',
        `To: ${or(input.platform, 'COVERED PLATFORM')}`,
        '',
        '1. Depiction to be removed',
        `Location: ${or(input.url, 'EXACT URL OR OTHER INFORMATION SUFFICIENT TO LOCATE IT')}`,
        '',
        '2. Statement',
        'I have a good faith belief that the intimate visual depiction identified above is not consensual.',
        `Information showing it was published without consent: ${or(input.details, 'BRIEF FACTS; DO NOT ATTACH THE IMAGE')}`,
        '',
        '3. Request',
        'Remove the depiction as soon as possible, and not later than 48 hours after receiving this request, and make reasonable efforts to identify and remove any known identical copies.',
        '',
        '4. Contact',
        ...contactLines(input),
        '',
        '5. Signature of the identifiable individual or a person authorized to act for them',
        `Signature: ${input.signature?.trim() ? `/s/ ${input.signature.trim()}` : '[SIGNATURE OF THE SENDER]'}`,
        `Date: ${or(input.date, 'DATE SIGNED')}`,
    ].join('\n');
}

export interface DigitalReplicaNoticeInput extends NoticeSender {
    recipient: string;
    subjectOfNotice?: string;
    url?: string;
    evidenceRef?: string;
}

/**
 * Voice and likeness are not protected by 17 U.S.C. § 512, so this is a notice under the platform's
 * own policy and applicable state law. It gives knowledge of lack of authorization, which Tenn. Code
 * Ann. § 47-25-1105 makes relevant. It does not rely on the proposed NO FAKES Act.
 */
export function buildDigitalReplicaNotice(input: DigitalReplicaNoticeInput): string {
    return [
        'NOTICE OF UNAUTHORIZED AI DIGITAL REPLICA OF VOICE OR LIKENESS',
        '',
        `To: ${input.recipient}`,
        '',
        '1. Person whose voice or likeness is used',
        `${or(input.subjectOfNotice ?? input.ownerName, 'FULL LEGAL NAME AND PROFESSIONAL NAME')}`,
        '',
        '2. Material',
        `Location: ${or(input.url, 'EXACT URL OF THE MATERIAL')}`,
        `Evidence: ${or(input.evidenceRef, 'ATTACH SUPPORTING EVIDENCE BEFORE SENDING')}`,
        '',
        '3. Statements',
        'I have a good faith belief that the material contains an AI-generated or digitally altered replica of the voice or likeness of the person named above, and that the person did not authorize its creation, publication, distribution, or other use.',
        'This notice gives you knowledge that the use is not authorized. No license, waiver, or consent is granted by this notice.',
        'All rights are reserved under applicable law, including, where it applies, Tenn. Code Ann. § 47-25-1105, other right-of-publicity law, and your own policies.',
        '',
        '4. Request',
        'Remove or disable access to the material, stop its monetization and recommendation, and preserve all related account and upload records.',
        '',
        '5. Contact',
        ...contactLines(input),
        '',
        '6. Signature',
        `Signature: ${input.signature?.trim() ? `/s/ ${input.signature.trim()}` : '[SIGNATURE OF THE SENDER]'}`,
        `Capacity: ${input.capacity === 'owner' ? 'The person named above' : input.capacity === 'agent' ? 'Authorized representative' : '[PERSON NAMED ABOVE OR AUTHORIZED REPRESENTATIVE]'}`,
        `Date: ${or(input.date, 'DATE SIGNED')}`,
    ].join('\n');
}

/** Placeholders left in a notice. A notice with any of these is not ready to send. */
export function missingNoticeFields(notice: string): string[] {
    return Array.from(new Set(notice.match(/\[[A-Z][A-Z ,;/]+\]/g) ?? [])).map((field) => field.slice(1, -1));
}
