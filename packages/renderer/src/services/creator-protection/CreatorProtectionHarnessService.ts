import { buildDigitalReplicaNotice, buildDmcaNotice, buildIntimateImageRemovalRequest } from '@/services/legal/takedownNotices';
import type {
  HarnessEvidenceRef,
  HarnessFinding,
  HarnessLegalBasis,
  HarnessRecommendation,
} from '@/services/business-harness/types';
import { createHarnessRun } from '@/services/business-harness/types';
import {
  judgeContractAIClauseProtection,
  judgeCreatorIncidentClassification,
} from '@/config/typesafeJudgments';
import type {
  CreatorProtectionReadinessOutput,
  CreatorProtectionRun,
  EvidencePacket,
  IdentityProtectionProfile,
  LegalSourceSnapshot,
  ReplicaIncident,
  ReplicaIncidentType,
  TakedownCase,
  TakedownRoute,
  VoiceLikenessConsentRecord,
  AuthorizedReplicaLicense,
} from '@/services/creator-protection/types';

export const CREATOR_PROTECTION_SOURCES: LegalSourceSnapshot[] = [
  {
    id: 'take_it_down_act_2025',
    label: 'TAKE IT DOWN Act',
    jurisdiction: 'federal',
    status: 'enacted',
    effectiveDate: '2025-05-19',
    sourceUrl: 'https://www.law.cornell.edu/uscode/text/47/223a',
    summary: '47 U.S.C. § 223a. Covered platforms must remove a nonconsensual intimate visual depiction, and make reasonable efforts to remove known identical copies, within 48 hours of a valid written request. The process was due by May 19, 2026. It does not cover music voice clones.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
  {
    id: 'no_fakes_act_2025',
    label: 'NO FAKES Act of 2025',
    jurisdiction: 'federal',
    status: 'proposed',
    sourceUrl: 'https://www.congress.gov/bill/119th-congress/senate-bill/1367/all-info',
    summary: 'Proposed federal digital-replica right for voice and visual likeness. Not law: no notice or claim may rely on it unless its official status changes.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
  {
    id: 'copyright_office_digital_replicas_part_1',
    label: 'U.S. Copyright Office AI Report Part 1: Digital Replicas',
    jurisdiction: 'federal',
    status: 'guidance',
    sourceUrl: 'https://copyright.gov/ai/Copyright-and-Artificial-Intelligence-Part-1-Digital-Replicas-Report.pdf',
    summary: 'Copyright Office recommends federal digital-replica legislation and separates voice/persona rights from copyright in sound recordings.',
    attorneyReviewRequired: true,
    checkedAt: '2026-05-28',
  },
  {
    id: 'copyright_office_ai_copyrightability_part_2',
    label: 'U.S. Copyright Office AI Report Part 2: Copyrightability',
    jurisdiction: 'federal',
    status: 'guidance',
    sourceUrl: 'https://www.copyright.gov/newsnet/2025/1060.html?trk=public_post_comment-text',
    summary: 'AI-assisted work can be copyrightable when sufficient human authorship exists; mere prompts are not enough.',
    attorneyReviewRequired: true,
    checkedAt: '2026-05-28',
  },
  {
    id: 'tennessee_elvis_act_2024',
    label: 'Tennessee ELVIS Act',
    jurisdiction: 'state',
    status: 'enacted',
    effectiveDate: '2024-07-01',
    sourceUrl: 'https://www.tn.gov/governor/news/2024/3/21/photos--gov--lee-signs-elvis-act-into-law.html',
    summary: 'Tenn. Code Ann. § 47-25-1105. Protects name, photograph, voice, and likeness, including a simulated voice. Reaches making a voice or likeness available to the public, and tools whose primary purpose is producing it, with knowledge that the use was not authorized. Whether Tennessee law applies depends on the facts.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
  {
    id: 'dmca_512',
    label: 'DMCA notice and takedown',
    jurisdiction: 'federal',
    status: 'enacted',
    sourceUrl: 'https://www.law.cornell.edu/uscode/text/17/512',
    summary: '17 U.S.C. § 512(c)(3) sets what a copyright takedown notice must contain. § 512(f) makes a knowing material misrepresentation in one a basis for damages and attorney fees. It covers copyright, not voice or likeness.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
  {
    id: 'california_labor_927',
    label: 'California Labor Code § 927',
    jurisdiction: 'state',
    status: 'enacted',
    effectiveDate: '2025-01-01',
    sourceUrl: 'https://california.public.law/codes/labor_code_section_927',
    summary: 'A digital replica term in a personal or professional services contract is unenforceable for new performances when it replaces work the person would have done, lacks a reasonably specific description of the intended uses, and the person had neither legal counsel nor a qualifying union on those terms.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
  {
    id: 'new_york_gob_5_302',
    label: 'New York General Obligations Law § 5-302',
    jurisdiction: 'state',
    status: 'enacted',
    sourceUrl: 'https://www.nysenate.gov/legislation/laws/GOB/5-302',
    summary: 'A digital replica term in a personal or professional services contract is void for new performances when it replaces in-person work, lacks a reasonably specific description of the intended use, and the person had neither legal counsel nor a qualifying union on those terms.',
    attorneyReviewRequired: true,
    checkedAt: '2026-11-30',
  },
];

export interface ProtectionProfileInput {
  userId: string;
  legalName?: string;
  artistName?: string;
  state?: string;
  country?: string;
  entityName?: string;
  labelName?: string;
  publisherName?: string;
  pro?: IdentityProtectionProfile['pro'];
  ipiCae?: string;
  trademarkStatus?: IdentityProtectionProfile['trademarkStatus'];
  copyrightStatus?: IdentityProtectionProfile['copyrightStatus'];
  aiVoiceLikenessPermission?: IdentityProtectionProfile['aiVoiceLikenessPermission'];
  monitoringOptIn?: boolean;
  biometricFingerprintOptIn?: boolean;
}

export interface WorkProtectionInput {
  workTitle?: string;
  isrc?: string;
  upc?: string;
  iswc?: string;
  catalogNumber?: string;
  copyrightRegistration?: string;
  proWorkId?: string;
  humanAuthorshipStatement?: string;
}

export class CreatorProtectionHarnessService {
  createIdentityProtectionProfile(input: ProtectionProfileInput): IdentityProtectionProfile {
    const now = new Date().toISOString();
    return {
      id: `identity_profile_${Date.now()}`,
      userId: input.userId,
      legalName: input.legalName,
      artistName: input.artistName,
      state: input.state,
      country: input.country ?? 'US',
      entityName: input.entityName,
      labelName: input.labelName,
      publisherName: input.publisherName,
      pro: input.pro ?? 'None',
      ipiCae: input.ipiCae,
      trademarkStatus: input.trademarkStatus ?? 'unknown',
      copyrightStatus: input.copyrightStatus ?? 'unknown',
      aiVoiceLikenessPermission: input.aiVoiceLikenessPermission ?? 'not_authorized',
      monitoringOptIn: input.monitoringOptIn ?? false,
      biometricFingerprintOptIn: input.biometricFingerprintOptIn ?? false,
      createdAt: now,
      updatedAt: now,
    };
  }

  compileReadiness(input: {
    profile: IdentityProtectionProfile;
    works?: WorkProtectionInput[];
    evidenceRefs?: HarnessEvidenceRef[];
  }): CreatorProtectionRun {
    const readiness = scoreReadiness(input.profile, input.works ?? []);
    const findings = buildFindings(input.profile, readiness);
    const recommendations = buildRecommendations(readiness);
    const legalBasis: HarnessLegalBasis[] = CREATOR_PROTECTION_SOURCES;

    return createHarnessRun<CreatorProtectionReadinessOutput>({
      userId: input.profile.userId,
      domain: 'creator_protection',
      inputRefs: [
        { type: 'user', id: input.profile.userId, label: input.profile.artistName ?? input.profile.legalName ?? 'Not provided' },
        ...(input.works ?? []).map(work => ({ type: 'track' as const, id: work.isrc, label: work.workTitle })),
      ],
      scores: [{
        label: 'Creator Protection Readiness',
        value: readiness.score,
        max: 100,
        status: readiness.status === 'protected' ? 'good' : readiness.status === 'at_risk' ? 'blocked' : 'watch',
        rationale: readiness.nextActions[0] ?? 'Protection profile evaluated.',
      }],
      findings,
      recommendations,
      costLines: [],
      legalBasis,
      evidenceRefs: input.evidenceRefs ?? [],
      agentBriefs: [{
        agentId: 'legal',
        departmentId: 'legal',
        brief: 'Review creator protection readiness, AI voice/likeness permissions, and state/federal protection options.',
        inputs: readiness.blockers,
        blockedBy: readiness.status === 'at_risk' ? readiness.blockers : undefined,
      }, {
        agentId: 'security',
        departmentId: 'security',
        brief: 'Ensure evidence, monitoring, and any future fingerprinting flow has explicit user consent and audit trails.',
        inputs: ['identity profile', 'evidence refs', 'monitoring opt-in'],
      }],
      approvalGates: input.profile.biometricFingerprintOptIn ? [{
        id: 'biometric_fingerprint_review',
        label: 'Biometric/fingerprint monitoring review',
        reason: 'Voice/acoustic fingerprint monitoring requires explicit consent, deletion controls, and Security review.',
        requiredFor: 'enable fingerprint monitoring',
        riskTier: 'attorney_review',
      }] : [],
      assumptions: [
        'This harness provides operational triage and does not provide legal advice.',
        'NO FAKES is treated as proposed unless official bill status changes.',
        'TAKE IT DOWN routing applies only to qualifying nonconsensual intimate visual depiction scenarios.',
      ],
      confidence: readiness.score / 100,
      output: {
        profile: input.profile,
        readiness,
        lawSnapshots: CREATOR_PROTECTION_SOURCES,
      },
    });
  }

  classifyIncident(input: {
    userId: string;
    profileId?: string;
    suspectedUrl?: string;
    platform?: string;
    description: string;
    nonconsensualIntimateImagery?: boolean;
    evidenceRefs?: HarnessEvidenceRef[];
  }): ReplicaIncident {
    const text = `${input.description} ${input.suspectedUrl ?? ''} ${input.platform ?? ''}`.toLowerCase();
    const incidentType = classifyIncidentType(text, input.nonconsensualIntimateImagery);
    const route = routeForIncident(incidentType, text);
    const severity = severityForIncident(incidentType);
    return {
      id: `replica_incident_${Date.now()}`,
      userId: input.userId,
      profileId: input.profileId,
      incidentType,
      severity,
      status: 'needs_review',
      suspectedUrl: input.suspectedUrl,
      platform: input.platform,
      description: input.description,
      confidence: confidenceForIncident(incidentType, text),
      route,
      evidenceRefs: input.evidenceRefs ?? [],
      legalBasisRefs: legalBasisRefsForIncident(incidentType),
      createdAt: new Date().toISOString(),
    };
  }

  async classifyIncidentWithJev(input: {
    userId: string;
    profileId?: string;
    suspectedUrl?: string;
    platform?: string;
    description: string;
    nonconsensualIntimateImagery?: boolean;
    evidenceRefs?: HarnessEvidenceRef[];
  }): Promise<ReplicaIncident> {
    const baseline = this.classifyIncident(input);
    // TypeSafe safety invariant: deterministic NCII / TAKE IT DOWN triggers must never be downgraded by semantic judgment.
    if (input.nonconsensualIntimateImagery || baseline.incidentType === 'take_it_down_ncii') {
      return baseline;
    }

    const jevVerdict = await judgeCreatorIncidentClassification({
      description: input.description,
      suspectedUrl: input.suspectedUrl,
      platform: input.platform,
      nonconsensualIntimateImagery: input.nonconsensualIntimateImagery,
    });
    if (!jevVerdict) {
      return baseline;
    }

    const incidentType = jevVerdict.incidentType;
    const route = jevVerdict.route;
    return {
      ...baseline,
      incidentType,
      route,
      severity: severityForIncident(incidentType),
      confidence: jevVerdict.confidence,
      legalBasisRefs: legalBasisRefsForIncident(incidentType),
    };
  }

  generateEvidencePacket(input: {
    userId: string;
    title?: string;
    profileId?: string;
    incidentId?: string;
    work?: WorkProtectionInput;
    evidenceRefs?: HarnessEvidenceRef[];
    userDeclaration?: string;
  }): EvidencePacket {
    const work = input.work ?? {};
    return {
      id: `evidence_packet_${Date.now()}`,
      userId: input.userId,
      title: input.title ?? `Creator protection evidence packet${work.workTitle ? `: ${work.workTitle}` : ''}`,
      profileId: input.profileId,
      incidentId: input.incidentId,
      workTitle: work.workTitle,
      identifiers: {
        isrc: work.isrc,
        upc: work.upc,
        iswc: work.iswc,
        catalogNumber: work.catalogNumber,
        copyrightRegistration: work.copyrightRegistration,
        proWorkId: work.proWorkId,
      },
      evidenceRefs: input.evidenceRefs ?? [],
      declaration: input.userDeclaration ?? 'I am preparing this packet to document ownership, authorship, authorization status, and suspected misuse. This packet is for platform, attorney, or internal review and is not a guarantee of enforcement.',
      warnings: [
        'Attorney review is required before litigation, damages claims, or contested state-law publicity claims.',
        'Do not submit false or materially misleading takedown notices.',
      ],
      createdAt: new Date().toISOString(),
    };
  }

  prepareTakedownDraft(input: {
    userId: string;
    incident: ReplicaIncident;
    packet?: EvidencePacket;
    rightsholderName?: string;
    originalWorkTitle?: string;
  }): TakedownCase {
    const subject = subjectForRoute(input.incident.route, input.originalWorkTitle);
    return {
      id: `takedown_case_${Date.now()}`,
      userId: input.userId,
      incidentId: input.incident.id,
      route: input.incident.route,
      status: input.incident.route === 'attorney_escalation' ? 'ready_for_counsel' : 'needs_user_approval',
      recipient: recipientForRoute(input.incident.route, input.incident.platform),
      subject,
      draftText: buildTakedownText(input),
      approvalRequired: true,
      attorneyReviewRecommended: input.incident.route !== 'platform_impersonation',
      warnings: [
        'Draft only. No notice has been sent. Complete every item in square brackets and sign it yourself.',
        'A knowing material misrepresentation in a copyright notice can make the sender liable for damages and attorney fees (17 U.S.C. § 512(f)). Check that the use is not licensed and consider fair use first.',
        'User approval is required before sending.',
        'Attorney review is recommended for unclear rights, state-law claims, damages, or court action.',
      ],
      createdAt: new Date().toISOString(),
    };
  }

  reviewAIVoiceLikenessClause(contractText: string): {
    flags: string[];
    severity: 'low' | 'medium' | 'high';
    recommendedClause: string;
  } {
    const text = contractText.toLowerCase();
    const sentences = text
      .split(/(?:[.!?\n]+|;\s+)/)
      .map(s => s.trim())
      .filter(Boolean);

    const isNegatedSentence = (sentence: string): boolean => {
      return /\b(?:no|not|never|neither|nor|prohibit(?:ed|s|ing)?|forbid(?:den|s|ding)?|without\s+(?:prior\s+)?(?:written\s+)?(?:consent|approval|permission)|non-sublicensable|revocable|shall\s+not|may\s+not|must\s+not|is\s+not\s+(?:authorized|permitted|allowed)|are\s+not\s+(?:authorized|permitted|allowed)|expressly\s+excluded)\b/i.test(sentence);
    };

    const hasUnnegatedMatch = (pattern: RegExp): boolean => {
      if (sentences.length === 0) return false;
      return sentences.some(sentence => pattern.test(sentence) && !isNegatedSentence(sentence));
    };

    const clauseChecks: Array<[RegExp, string]> = [
      [/\bvoice\b/i, 'Contract references voice rights.'],
      [/\blikeness\b/i, 'Contract references likeness rights.'],
      [/digital replica/i, 'Contract references digital replica rights.'],
      [/synthetic/i, 'Contract references synthetic performance rights.'],
      [/training|train\s+models?/i, 'Contract references AI/model training rights.'],
      [/perpetual|perpetuity|forever/i, 'Contract may grant rights forever.'],
      [/\bsublicens(?:e|ing|able)\b/i, 'Contract may allow sublicensing.'],
      [/\birrevocable\b/i, 'Contract may limit revocation.'],
      [/voice clone/i, 'Contract references voice cloning rights.'],
      [/soundalike/i, 'Contract references soundalike rights.'],
      [/digital double/i, 'Contract references digital double rights.'],
    ];

    const flags = clauseChecks
      .filter(([pattern]) => hasUnnegatedMatch(pattern))
      .map(([, flag]) => flag);

    const highRiskPattern = /\b(?:training|train\s+models?|perpetual|perpetuity|forever|sublicens(?:e|ing|able)|irrevocable|voice clone|soundalike|digital double|digital replica|synthetic performance)\b/i;
    const highRisk = hasUnnegatedMatch(highRiskPattern);

    return {
      flags,
      severity: highRisk ? 'high' : flags.length ? 'medium' : 'low',
      recommendedClause: NO_REPLICA_RIGHTS_CLAUSE,
    };
  }

  async reviewAIVoiceLikenessClauseWithJev(contractText: string): Promise<{
    flags: string[];
    severity: 'low' | 'medium' | 'high';
    recommendedClause: string;
    jevVerdict?: Awaited<ReturnType<typeof judgeContractAIClauseProtection>>;
  }> {
    const baseline = this.reviewAIVoiceLikenessClause(contractText);
    const jevVerdict = await judgeContractAIClauseProtection(contractText);
    if (!jevVerdict) {
      return baseline;
    }

    if (jevVerdict.containsArtistProtectiveProhibition && !jevVerdict.grantsUnrestrictedAiTraining && !jevVerdict.grantsUnrestrictedVoiceLikenessClone) {
      return {
        flags: [],
        severity: 'low',
        recommendedClause: baseline.recommendedClause,
        jevVerdict,
      };
    }

    const mergedFlags = Array.from(new Set([...baseline.flags, ...jevVerdict.flags]));
    const severities = ['low', 'medium', 'high'] as const;
    const severity = severities[Math.max(severities.indexOf(baseline.severity), severities.indexOf(jevVerdict.severity))]!;
    return {
      flags: mergedFlags,
      severity,
      recommendedClause: baseline.recommendedClause,
      jevVerdict,
    };
  }

  createAIVoiceLicenseTerms(input: {
    userId: string;
    profileId: string;
    licensee: string;
    permittedUses?: string[];
    compensation?: string;
    intendedUse?: string;
    term?: string;
    territory?: string;
    representation?: 'legal_counsel' | 'labor_union';
  }): AuthorizedReplicaLicense {
    const terms = buildReplicaLicense(input);
    return {
      ...terms,
      status: 'draft',
      id: `replica_license_${Date.now()}`,
      userId: input.userId,
      profileId: input.profileId,
      licensee: input.licensee,
      permittedUses: input.permittedUses ?? ['Specific project use only after written approval'],
      prohibitedUses: ['model training', 'political endorsement', 'adult content', 'defamatory content', 'sublicensing without written approval', 'new songs without separate written approval'],
      compensation: input.compensation ?? '[COMPENSATION]',
      revocation: 'The licensor may revoke by written notice for use outside the described uses, nonpayment, or any use that implies an endorsement the licensor did not give.',
      approvalRequiredForNewUse: true,
      createdAt: new Date().toISOString(),
    };
  }

  createConsentRecord(input: {
    userId: string;
    profileId: string;
    grantee: string;
    scope: string;
  }): VoiceLikenessConsentRecord {
    return {
      id: `consent_${Date.now()}`,
      userId: input.userId,
      profileId: input.profileId,
      grantee: input.grantee,
      scope: input.scope,
      status: 'draft',
      createdAt: new Date().toISOString(),
    };
  }
}

export const creatorProtectionHarnessService = new CreatorProtectionHarnessService();

function scoreReadiness(profile: IdentityProtectionProfile, works: WorkProtectionInput[]) {
  let score = 20;
  const blockers: string[] = [];
  const strengths: string[] = [];
  const nextActions: string[] = [];

  if (profile.artistName) { score += 10; strengths.push('Artist name captured.'); } else { blockers.push('Artist name missing.'); nextActions.push('Add artist/stage name.'); }
  if (profile.legalName || profile.entityName) { score += 10; strengths.push('Legal identity/entity captured.'); } else { nextActions.push('Add legal name or entity for notices and registration packets.'); }
  if (profile.aiVoiceLikenessPermission === 'not_authorized') { score += 10; strengths.push('Default AI voice/likeness permission is not authorized.'); }
  if (profile.monitoringOptIn) { score += 8; strengths.push('Monitoring opt-in captured.'); } else { nextActions.push('Enable monitoring when the user wants ongoing alerts.'); }
  if (profile.biometricFingerprintOptIn) { blockers.push('Biometric/fingerprint monitoring needs Security and legal review.'); }
  if (profile.trademarkStatus === 'registered' || profile.trademarkStatus === 'pending') { score += 12; strengths.push('Trademark status is tracked.'); } else { nextActions.push('Run artist-name/brand trademark clearance.'); }
  if (profile.copyrightStatus === 'registered' || profile.copyrightStatus === 'pending') { score += 12; strengths.push('Copyright status is tracked.'); } else { nextActions.push('Prepare copyright registration packet for key works.'); }
  if (profile.pro && profile.pro !== 'None') { score += 8; strengths.push('PRO affiliation captured.'); } else { nextActions.push('Capture PRO/MLC readiness for compositions.'); }
  if (profile.ipiCae) { score += 5; strengths.push('IPI/CAE captured.'); }
  // Score ONLY actual copyright registrations as legal protection evidence; ISRC/UPC/ISWC are distribution identifiers (metadata hygiene), not copyright proof
  if (works.some(work => work.copyrightRegistration)) { score += 15; strengths.push('At least one work has a copyright registration (legal evidence).'); } else { nextActions.push('Register copyright for priority works via U.S. Copyright Office or equivalent.'); }
  if (works.some(work => work.isrc || work.upc || work.iswc)) { score += 5; strengths.push('Distribution identifiers (ISRC/UPC/ISWC) attached for discoverability.'); }

  const capped = Math.min(100, score);
  return {
    score: capped,
    status: capped >= 80 ? 'protected' as const : capped >= 50 ? 'partial' as const : 'at_risk' as const,
    blockers,
    strengths,
    nextActions: nextActions.length ? nextActions : ['Keep source-law snapshots current and review new incidents as they appear.'],
  };
}

function buildFindings(profile: IdentityProtectionProfile, readiness: ReturnType<typeof scoreReadiness>): HarnessFinding[] {
  return [
    ...readiness.blockers.map((blocker, index) => ({
      id: `creator_blocker_${index}`,
      domain: 'creator_protection' as const,
      severity: blocker.includes('Biometric') ? 'critical' as const : 'high' as const,
      title: blocker,
      detail: 'This item should be resolved before relying on automated monitoring or external legal workflows.',
      confidence: 'high' as const,
    })),
    {
      id: 'law_status_distinction',
      domain: 'creator_protection',
      severity: 'medium',
      title: 'Current law and proposed law must stay separated',
      detail: 'TAKE IT DOWN is enacted for qualifying NCII scenarios; NO FAKES is tracked as proposed in this baseline.',
      confidence: 'high',
      legalBasisRefs: ['take_it_down_act_2025', 'no_fakes_act_2025'],
    },
    {
      id: 'voice_not_copyright_itself',
      domain: 'creator_protection',
      severity: 'medium',
      title: 'Voice/persona protection is not the same as copyright registration',
      detail: 'Copyright can protect works and recordings, while voice/persona claims need publicity, unfair competition, contract, platform, state, or future federal replica-right analysis.',
      confidence: 'high',
      legalBasisRefs: ['copyright_office_digital_replicas_part_1'],
    },
    ...(profile.aiVoiceLikenessPermission === 'not_authorized' ? [{
      id: 'ai_voice_default_not_authorized',
      domain: 'creator_protection' as const,
      severity: 'info' as const,
      title: 'AI voice/likeness default is not authorized',
      detail: 'The user has not granted blanket AI voice or likeness usage rights.',
      confidence: 'high' as const,
    }] : []),
  ];
}

function buildRecommendations(readiness: ReturnType<typeof scoreReadiness>): HarnessRecommendation[] {
  return readiness.nextActions.map((action, index) => ({
    id: `creator_next_${index}`,
    domain: 'creator_protection',
    priority: readiness.status === 'at_risk' ? 'high' : 'medium',
    title: action,
    detail: 'Complete this step to improve creator protection readiness.',
    ownerAgentId: action.toLowerCase().includes('monitoring') ? 'security' : 'legal',
    approvalRequired: action.toLowerCase().includes('monitoring') || action.toLowerCase().includes('registration'),
    nextAction: action,
  }));
}

function classifyIncidentType(text: string, ncii?: boolean): ReplicaIncidentType {
  if (ncii || /(intimate|explicit|ncii|revenge porn|sexual deepfake)/.test(text)) return 'take_it_down_ncii';
  if (/(voice|vocal|clone|soundalike|sang as me|ai song)/.test(text)) return 'voice_clone';
  if (/(face|photo|image|likeness|deepfake video|video of me)/.test(text)) return 'likeness_image';
  if (/(artist name|stage name|trademark|logo|brand|endorsement)/.test(text)) return 'artist_name_brand_confusion';
  if (/(fake account|impersonat|scam|fraud|pretending to be me)/.test(text)) return 'impersonation_fraud';
  if (/(copyright|stole my song|uploaded my track|used my beat|sampled my recording)/.test(text)) return 'copyright_infringement';
  if (/(platform|policy|terms|community guidelines)/.test(text)) return 'platform_policy_violation';
  return 'uncertain';
}

function routeForIncident(type: ReplicaIncidentType, text: string): TakedownRoute {
  if (type === 'take_it_down_ncii') return 'take_it_down_ftc';
  if (type === 'copyright_infringement') return 'dmca';
  if (type === 'voice_clone' || type === 'likeness_image') return 'platform_digital_replica';
  if (type === 'artist_name_brand_confusion') return text.includes('dsp') || text.includes('spotify') || text.includes('apple') ? 'dsp_duplicate_fraud' : 'trademark_brand_confusion';
  if (type === 'impersonation_fraud') return 'platform_impersonation';
  return 'attorney_escalation';
}

function severityForIncident(type: ReplicaIncidentType) {
  if (type === 'take_it_down_ncii' || type === 'impersonation_fraud') return 'critical' as const;
  if (type === 'voice_clone' || type === 'likeness_image') return 'high' as const;
  if (type === 'copyright_infringement' || type === 'artist_name_brand_confusion') return 'medium' as const;
  return 'low' as const;
}

function confidenceForIncident(type: ReplicaIncidentType, text: string): number {
  if (type === 'uncertain') return 0.25;
  return text.length > 80 ? 0.82 : 0.65;
}

function legalBasisRefsForIncident(type: ReplicaIncidentType): string[] {
  if (type === 'take_it_down_ncii') return ['take_it_down_act_2025'];
  if (type === 'voice_clone' || type === 'likeness_image') return ['copyright_office_digital_replicas_part_1', 'tennessee_elvis_act_2024'];
  if (type === 'copyright_infringement') return ['dmca_512'];
  return ['copyright_office_digital_replicas_part_1'];
}

function subjectForRoute(route: TakedownRoute, workTitle?: string): string {
  const target = workTitle ? ` for "${workTitle}"` : '';
  switch (route) {
    case 'dmca': return `DMCA takedown notice${target}`;
    case 'take_it_down_ftc': return 'TAKE IT DOWN Act platform removal request';
    case 'platform_digital_replica': return `Unauthorized AI digital replica notice${target}`;
    case 'platform_impersonation': return 'Impersonation/fraud report';
    case 'trademark_brand_confusion': return 'Artist name, brand, or false endorsement notice';
    case 'dsp_duplicate_fraud': return 'DSP duplicate/fraud release report';
    default: return 'Attorney review request';
  }
}

function recipientForRoute(route: TakedownRoute, platform?: string): string {
  if (route === 'take_it_down_ftc') return 'Platform removal portal / FTC follow-up if platform fails to act';
  if (route === 'attorney_escalation') return 'Qualified entertainment/IP attorney';
  return platform ? `${platform} trust and safety / rights portal` : 'Platform rights/trust portal';
}

function buildTakedownText(input: {
  incident: ReplicaIncident;
  packet?: EvidencePacket;
  rightsholderName?: string;
  originalWorkTitle?: string;
}): string {
  const { incident, packet } = input;
  const recipient = recipientForRoute(incident.route, incident.platform);
  const sender = { ownerName: input.rightsholderName };
  const work = input.originalWorkTitle ?? packet?.workTitle;
  if (incident.route === 'dmca') {
    return buildDmcaNotice({ ...sender, platform: incident.platform, workTitle: work, infringingUrl: incident.suspectedUrl });
  }
  if (incident.route === 'take_it_down_ftc') {
    return buildIntimateImageRemovalRequest({ ...sender, platform: incident.platform, url: incident.suspectedUrl });
  }
  if (incident.route === 'platform_digital_replica') {
    return buildDigitalReplicaNotice({ ...sender, recipient, url: incident.suspectedUrl, evidenceRef: packet?.id });
  }
  const name = input.rightsholderName ?? '[RIGHTSHOLDER NAME]';
  return [
    `To: ${recipient}`,
    '',
    `I am ${name}, or an authorized representative of ${name}. I am reporting suspected misuse involving ${work ?? '[ORIGINAL WORK / IDENTITY]'}.`,
    '',
    `Reported URL or location: ${incident.suspectedUrl ?? '[EXACT URL OF THE MATERIAL]'}`,
    `Incident type: ${incident.incidentType.replaceAll('_', ' ')}`,
    '',
    'I have a good faith belief that the reported material violates the rights or policies identified in the attached evidence.',
    packet ? `Evidence packet: ${packet.id}` : 'Evidence packet: [ATTACH SUPPORTING EVIDENCE BEFORE SENDING]',
    '',
    'Please review the material under the process that applies and tell me the outcome. All rights are reserved.',
    '',
    'Name: ' + name,
    'Contact: [EMAIL AND TELEPHONE]',
    'Signature: [SIGNATURE OF THE SENDER]',
    'Date: [DATE SIGNED]',
  ].join('\n');
}

/** Default position for any contract that does not grant replica rights. */
export const NO_REPLICA_RIGHTS_CLAUSE =
  'No AI Rights. Notwithstanding any other provision, no right is granted to use the Artist\'s name, voice, likeness, performances, recordings, compositions, or data to train, develop, or improve any AI model, or to create or use any voice clone, digital replica, or synthetic performance. '
  + 'Any such right requires a separate writing signed by the Artist that specifically describes each intended use and states its term, territory, compensation, sublicensing limits, revocation rights, and deletion duties, and that the Artist negotiated with their own legal counsel or a labor union whose collective bargaining agreement expressly addresses digital replicas. '
  + 'Any use without that writing is a material breach. This clause survives termination.';

/** License text built to meet Cal. Lab. Code § 927 and N.Y. Gen. Oblig. Law § 5-302; it stays a draft until signed. */
function buildReplicaLicense(input: {
  licensee: string;
  permittedUses?: string[];
  compensation?: string;
  intendedUse?: string;
  term?: string;
  territory?: string;
  representation?: 'legal_counsel' | 'labor_union';
}): { licenseText: string; missingTerms: string[] } {
  const intendedUse = input.intendedUse?.trim() || input.permittedUses?.filter(Boolean).join('; ') || '';
  const missingTerms = [
    !intendedUse && 'Reasonably specific description of each intended use',
    !input.compensation?.trim() && 'Compensation',
    !input.term?.trim() && 'Term',
    !input.territory?.trim() && 'Territory',
    !input.representation && 'Legal counsel or a qualifying labor union for the artist on these terms',
    'Signatures of both parties, and the artist\'s initials on sections 2 and 7',
  ].filter((term): term is string => Boolean(term));
  const licenseText = [
    'LIMITED DIGITAL REPLICA LICENSE',
    '',
    `1. Parties. Licensor: [ARTIST FULL LEGAL NAME]. Licensee: ${input.licensee || '[LICENSEE FULL LEGAL NAME]'}. Effective date: [EFFECTIVE DATE].`,
    `2. Intended use. Licensee may create and use an AI-generated replica of Licensor's voice or likeness only for: ${intendedUse || '[SPECIFIC DESCRIPTION OF EACH INTENDED USE]'}. Any other use requires a new signed writing. Licensor's initials: ______`,
    `3. Term and territory. Term: ${input.term?.trim() || '[TERM]'}. Territory: ${input.territory?.trim() || '[TERRITORY]'}. The license is non-exclusive, non-transferable, and may not be sublicensed without Licensor's signed consent.`,
    `4. Compensation. ${input.compensation?.trim() || '[COMPENSATION]'}`,
    '5. Not permitted. Training or improving any AI model beyond what the described use strictly requires; new songs or performances not described in section 2; political, adult, defamatory, or false-endorsement use; and any use after the term ends.',
    '6. Revocation and deletion. Licensor may revoke by written notice for use outside section 2, nonpayment, or false endorsement. Within 30 days after the term ends or revocation, Licensee must stop all use, delete the replica, its source recordings, and any model made from them, and certify deletion in writing.',
    `7. Representation. Licensor was represented on these terms by ${input.representation === 'legal_counsel' ? 'legal counsel: [ATTORNEY NAME AND BAR JURISDICTION]' : input.representation === 'labor_union' ? 'a labor union whose collective bargaining agreement expressly addresses digital replicas: [UNION AND AGREEMENT]' : '[LEGAL COUNSEL OR QUALIFYING LABOR UNION]'}. Licensor's initials: ______`,
    '8. Ownership. Licensor keeps all rights in their name, voice, and likeness. Nothing here transfers copyright or any right not stated.',
    '9. General. Governing law: [GOVERNING LAW]. This is the entire agreement on its subject and changes only by a writing signed by both parties. If a term is unenforceable, the rest remains. It may be signed in counterparts and by electronic signature, each of which has the same effect as an original.',
    '',
    'Licensor signature: ____________________  Printed legal name: ____________________  Date: __________',
    'Licensee signature: ____________________  Printed name and title: ________________  Date: __________',
  ].join('\n');
  return { licenseText, missingTerms };
}
