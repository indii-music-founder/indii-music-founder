import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import type { z } from 'zod';

/**
 * Deterministic agreement templates (docs/plans/deel-patterns-bos-plan-2026-11-28.md §3.1).
 *
 * Clause text is fixed, versioned, and filled only through typed slots; no
 * generated legal language. The same template, version, and fields always
 * render the same text and hashes. A template whose wording the owner has not
 * approved renders with a visible draft banner, and `renderAgreement` reports
 * `signable: false`, so signing (§3.3) can refuse it.
 *
 * indii prepares these documents; it is not a party, lawyer, publisher, or
 * PRO. Every rendered document carries that disclosure.
 */

export type AgreementJurisdiction = 'US';

export interface AgreementClause {
    readonly id: string;
    readonly heading: string;
    /** Fixed text; `{{slot}}` tokens are filled from `slots(fields)`. */
    readonly body: string;
}

export interface AgreementSchedule {
    readonly heading: string;
    readonly lines: readonly string[];
}

export type AgreementApproval =
    | { readonly status: 'draft' }
    | { readonly status: 'approved'; readonly approvedBy: string; readonly approvedAt: string };

export interface AgreementTemplate<TFields> {
    readonly templateId: string;
    readonly version: number;
    readonly title: string;
    readonly jurisdiction: AgreementJurisdiction;
    readonly approval: AgreementApproval;
    readonly fieldsSchema: z.ZodType<TFields>;
    readonly clauses: readonly AgreementClause[];
    slots(fields: TFields): Record<string, string>;
    schedules(fields: TFields): readonly AgreementSchedule[];
}

export interface RenderedAgreement {
    templateId: string;
    version: number;
    text: string;
    /** sha256 of the canonical {templateId, version, fields}: the agreement's identity. */
    contentHash: string;
    /** sha256 of `text`: what a signer actually saw and agreed to. */
    textHash: string;
    signable: boolean;
}

export const AGREEMENT_DISCLOSURE =
    'indii prepared this document from information entered in the app. indii is not a party to it and is not ' +
    'a lawyer, publisher, or performing rights organization. It does not decide who owns what or who is paid. ' +
    'Each party should read it carefully and get independent legal advice if unsure.';

export const DRAFT_BANNER = 'DRAFT: the wording of this template has not been approved. Do not sign.';

const SLOT_PATTERN = /\{\{([a-zA-Z][a-zA-Z0-9]*)\}\}/g;

export class AgreementRenderError extends Error {
    constructor(message: string, readonly issues: readonly string[] = []) {
        super(message);
        this.name = 'AgreementRenderError';
    }
}

/** JSON with object keys sorted at every level, so equal values hash equally. */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .filter(([, entry]) => entry !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

export function sha256Hex(text: string): string {
    return bytesToHex(sha256(utf8ToBytes(text)));
}

/** Slot names a template's clauses reference. */
export function templateSlotNames(template: Pick<AgreementTemplate<unknown>, 'clauses'>): string[] {
    const names = new Set<string>();
    for (const clause of template.clauses) {
        for (const match of clause.body.matchAll(SLOT_PATTERN)) names.add(match[1]!);
    }
    return [...names].sort();
}

/**
 * Slot values are single-line text: line breaks become spaces (no fake headings
 * or clauses) and slot braces are removed. Leading spaces are kept on purpose
 * so a slot can supply its own separator.
 */
function sanitizeSlotValue(value: string): string {
    return value.replace(/[\r\n\t]+/g, ' ').replace(/\{\{|\}\}/g, '');
}

export function renderAgreement<TFields>(template: AgreementTemplate<TFields>, input: unknown): RenderedAgreement {
    const parsed = template.fieldsSchema.safeParse(input);
    if (!parsed.success) {
        throw new AgreementRenderError(
            `Fields do not satisfy ${template.templateId} v${template.version}.`,
            parsed.error.issues.map(issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
        );
    }
    const fields = parsed.data;
    const slots = template.slots(fields);
    const missing = templateSlotNames(template).filter(name => typeof slots[name] !== 'string');
    if (missing.length > 0) throw new AgreementRenderError('Template slots have no value.', missing);

    const lines: string[] = [];
    if (template.approval.status !== 'approved') lines.push(DRAFT_BANNER, '');
    lines.push(template.title.toUpperCase(), `Template ${template.templateId} v${template.version} · Jurisdiction: ${template.jurisdiction}`, '');
    template.clauses.forEach((clause, index) => {
        lines.push(`${index + 1}. ${clause.heading}`);
        lines.push(clause.body.replace(SLOT_PATTERN, (_, name: string) => sanitizeSlotValue(slots[name]!)));
        lines.push('');
    });
    for (const schedule of template.schedules(fields)) {
        lines.push(schedule.heading.toUpperCase());
        for (const line of schedule.lines) lines.push(sanitizeSlotValue(line));
        lines.push('');
    }
    lines.push('ABOUT THIS DOCUMENT', AGREEMENT_DISCLOSURE);
    const text = `${lines.join('\n')}\n`;

    return {
        templateId: template.templateId,
        version: template.version,
        text,
        contentHash: sha256Hex(canonicalJson({ templateId: template.templateId, version: template.version, fields })),
        textHash: sha256Hex(text),
        signable: template.approval.status === 'approved',
    };
}
