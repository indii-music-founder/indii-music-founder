/** Artist Passport prospects: API response types, follow-up statuses and outreach email templates. */
export interface ProspectAssessment {
  id: string;
  createdAt: string | null;
  updatedAt: string | null;
  clientSessionId: string;
  artistName: string | null;
  email: string | null;
  hasEmail: boolean;
  careerStage: string;
  genre: string;
  proAffiliation: string;
  mlcRegistered: string;
  distributor: string;
  releaseStatus: string;
  goals: string[];
  marketingConsent: boolean;
  assessmentConsent: boolean;
  claimedByUid: string | null;
  claimedAt: string | null;
  source: string;
  campaign?: Record<string, string>;
  rightsGaps: string[];
  followUpStatus: string;
  lastContactedAt: string | null;
  contactCount: number;
  notes: string;
}

export interface ProspectsSummary {
  totalAssessments: number;
  emailCapturedCount: number;
  assessmentCopyRequestedCount: number;
  claimedAccountCount: number;
  rightsGapsCount: number;
  conversionRates?: {
    emailCaptureRate: number;
    copyRequestRate: number;
    accountClaimRate: number;
    rightsGapRate: number;
  };
  channelAttribution?: Record<string, {
    total: number;
    emails: number;
    copyRequested: number;
    claimed: number;
    rightsGaps: number;
  }>;
  campaignAttribution?: Record<string, { total: number; emails: number; copyRequested: number; claimed: number }>;
  stageBreakdown?: Record<string, number>;
  genreBreakdown?: Record<string, number>;
  rightsGapsBreakdown?: Record<string, number>;
}

export interface ProspectsResponse {
  summary: ProspectsSummary;
  prospects: ProspectAssessment[];
}

export interface ArtistCommunication {
  id: string;
  artistEmail: string;
  from: string;
  subject: string;
  message: string;
  sentAt: string;
  provider: string;
  status: string;
}

export const FOLLOW_UP_STATUSES = [
  { id: 'not_contacted', label: 'Not Contacted', color: 'border-white/10 bg-white/5 text-white/40' },
  { id: 'contacted', label: 'Contacted', color: 'border-[#4bd5ee]/30 bg-[#4bd5ee]/10 text-[#4bd5ee]' },
  { id: 'follow_up_needed', label: 'Follow-Up Needed', color: 'border-amber-400/30 bg-amber-400/10 text-amber-300' },
  { id: 'in_discussion', label: 'In Discussion', color: 'border-purple-400/30 bg-purple-400/10 text-purple-300' },
  { id: 'invited', label: 'Beta Invited', color: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' },
];

export const EMAIL_TEMPLATES = [
  {
    id: 'diagnostic_copy',
    label: 'Diagnostic Summary & Copy',
    subject: () =>
      `Your Artist Passport Diagnostic Summary — indii.music`,
    body: (p?: ProspectAssessment) => {
      const name = p?.artistName || 'there';
      const gaps = p?.rightsGaps && p.rightsGaps.length > 0
        ? `\nKey Royalty & Rights Observations:\n${p.rightsGaps.map((g) => `• ${g}`).join('\n')}\n`
        : '';
      return `Hi ${name},\n\nThanks for completing your Artist Passport diagnostic assessment on indii.music! Here is the confirmed record of your diagnostic profile:\n\n• Career Stage: ${p?.careerStage || 'Unspecified'}\n• Genre: ${p?.genre || 'Unspecified'}\n• PRO Affiliation: ${p?.proAffiliation || 'None'}\n• The MLC Status: ${p?.mlcRegistered || 'Unregistered'}\n• Distribution: ${p?.distributor || 'None'}\n• Target Release Window: ${p?.releaseStatus || 'Unspecified'}\n• Primary Goals: ${p?.goals?.join(', ') || 'Independent growth'}\n${gaps}\nIf you would like a personal walk-through of how indii can automate your royalty collection and distribution pipeline, feel free to reply directly to this email.\n\nBest regards,\nThe indii Team`;
    },
  },
  {
    id: 'rights_gap',
    label: 'Royalty & Rights Gap Advisory',
    subject: () =>
      `Protecting your uncollected royalties — indii.music diagnostic follow-up`,
    body: (p?: ProspectAssessment) => {
      const name = p?.artistName || 'there';
      const gapDetails = p?.rightsGaps && p.rightsGaps.length > 0
        ? p.rightsGaps.join(' and ')
        : 'uncollected mechanical streaming royalties';
      return `Hi ${name},\n\nFounder here at indii.music. I reviewed your recent Artist Passport diagnostic and wanted to follow up directly regarding your rights and royalty setup.\n\nYour diagnostic indicated: ${gapDetails}.\n\nWithout direct registrations, up to 15-20% of your global streaming revenue and mechanicals sit in distributor or DSP black boxes indefinitely. indii is built specifically to automate mechanical claims and ensure you keep 100% of your earnings.\n\nWould you be open to a 10-minute demo this week to see how we can plug those gaps for your upcoming releases?\n\nBest,\nindii Team`;
    },
  },
  {
    id: 'beta_invite',
    label: 'Beta Access & Demo Invitation',
    subject: () =>
      `Your indii.music Studio Beta Access`,
    body: (p?: ProspectAssessment) => {
      const name = p?.artistName || 'there';
      return `Hi ${name},\n\nWe saw you completed your Artist Passport diagnostic on indii.music! Based on your target goals (${p?.goals?.join(', ') || 'independent releases'}), we would love to invite you to test our private studio beta.\n\nLet us know if you'd like us to set up an onboarding session or if you have any questions.\n\nBest,\nThe indii Team`;
    },
  },
  {
    id: 'custom',
    label: 'Custom Message',
    subject: () => '',
    body: () => '',
  },
];
