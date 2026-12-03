# Counsel review packet: legal notices, contracts and disclosures (2026-11-30)

Prepared by an AI coding agent, not a lawyer. Nothing here has been reviewed by an attorney. No software wording can guarantee that a contract or notice is enforceable: that depends on the facts, the parties' capacity and assent, consideration, and the governing law.

## What changed and the law it follows

| Text | Source read on 2026-11-30 | How it was read |
|---|---|---|
| Copyright notice (`services/legal/takedownNotices.ts`, DMCA generator, Creator Protection) | [17 U.S.C. § 512(c)(3), (f)](https://www.law.cornell.edu/uscode/text/17/512) | Statute text |
| Intimate image removal request | [47 U.S.C. § 223a](https://www.law.cornell.edu/uscode/text/47/223a) | Statute text |
| Electronic signature clause | [15 U.S.C. § 7001](https://www.law.cornell.edu/uscode/text/15/7001) | Statute text |
| Replica license and no-AI-rights clause | [Cal. Lab. Code § 927](https://california.public.law/codes/labor_code_section_927), [N.Y. Gen. Oblig. Law § 5-302](https://www.nysenate.gov/legislation/laws/GOB/5-302) | Statute text; the California copy is a private publisher's |
| AI disclosure on legal output | [Cal. Bus. & Prof. Code § 17941](https://california.public.law/codes/business_and_professions_code_section_17941), [EU AI Act art. 50](https://artificialintelligenceact.eu/article/50/) | Text; both are unofficial copies |
| Digital replica notice | [Tenn. Code Ann. § 47-25-1105](https://www.lw.com/admin/upload/SiteAttachments/The-ELVIS-Act-Tennessee-Shakes-Up-Its-Right-of-Publicity-Law-and-Takes-On-Generative-AI.pdf) | Law firm summary that quotes it; statute text not read |
| NO FAKES Act removed as a legal basis | [Bill tracker](https://regulations.ai/regulations/RAI-US-NA-S136700-2025), [law firm analysis](https://www.paulhastings.com/insights/client-alerts/the-next-music-asset-how-the-no-fakes-act-could-reshape-music-licensing-investment-and-commercialization-in-the-ai-era) | Search summaries only: introduced April 2025, reported as not enacted |

Written from general knowledge and not checked against a source: the signed-writing rule for copyright transfers (17 U.S.C. § 204), the fair use step before a takedown (*Lenz v. Universal*), and the Copyright Office agent directory link.

## Not verified

- Illinois Digital Voice and Likeness Protection Act, Utah's disclosure law, and New York S7263 (chatbot legal advice, reported as proposed in March 2026). Official sites refused automated reading.
- EU art. 50 applied from 2 August 2026 according to secondary sources, with a limited grace period for some systems under 50(2) to 2 December 2026. Whether indii's generated audio, images and video carry the required machine-readable marking was not checked.
- California SB 574 (attorneys' use of generative AI, effective January 1, 2027) appears to regulate attorneys, not indii. Confirm.

## Problems found in the product

Fixed on `claude/legal-wording`:

1. The Creator Protection copyright draft lacked the signature, contact, accuracy and perjury statements § 512(c)(3) requires.
2. The DMCA generator signed for the user, put the accuracy of the whole notice under penalty of perjury (the statute covers only authority to act), asserted ownership of both the recording and the composition, collected no address or telephone, listed unverified platform addresses, and did not escape user input in the HTML it produced.
3. Contract tools announced an "Enforceable contract", gave a made-up score of 70 when a review could not be read, reported an arbitration clause whether or not one existed, told the model it was an attorney, and defaulted to California law and invented terms.
4. Voice-clone incidents cited the NO FAKES Act, which is not law.
5. The website says generated audio is "strictly barred from release in our code", but the rule was never called. Release building and the wizard now refuse a recording **declared** as fully generated.

Open, needing the owner or counsel:

1. **Terms acceptance.** Sign-up and sign-in link to the Terms but do not ask for agreement or record it. Without clear notice and recorded assent, the Terms may not bind users. This is the largest gap. Founding Owner and Founding Artist acceptance is recorded.
2. **"Strictly barred" and "No machine-generated tracks get in".** Enforcement relies on the artist's own declaration. Narrow the claim or add detection.
3. **"Pre-registered and protected from automated platform takedowns"** (PrinciplesSection). No support was found; substantiate or remove it.
4. **Default "no AI" answers.** The release wizard and two agent tools record "no AI used" when nobody answered. A statement the artist did not make should not be delivered for them.
5. **FoundersPortal**: "By downloading indii, you agree to the Founders Agreement" relies on downloading as assent.

## Questions for counsel

1. Approve or correct the notice texts, the no-AI-rights clause and the replica license. Is the 30-day deletion period right?
2. Does offering these drafts raise unauthorized practice of law concerns in Michigan and the states served?
3. Is the AI disclosure sufficient in each market, and must it appear before the first message?
4. Which terms, governing law and dispute process should the click-through acceptance use?


## Continuation implementation — 2026-11-30

- New email-account signup now presents an unchecked agreement checkbox with links to the Studio Terms and Privacy Policy. The auth action refuses missing/outdated acceptance before creating an account, and stores the Terms version (`2026-04-15`), document path, method and server timestamp in the user profile. This is a mutable profile record, not an immutable legal audit trail. Existing-user reacceptance, new third-party account assent, and counsel review remain open.
- The release wizard starts with no content declaration, offers three exclusive answers, and rejects unanswered/direct submissions. Preparation and export tools no longer invent a negative answer. The shared XML builder also refuses declared fully generated recordings outside takedown actions.
- Purge messages validate against their own root and round-trip as takedowns. This is structural validation, not XSD/profile approval.
- PrinciplesSection and Passport copy now describe declaration-based refusal and do not promise detection or protection from platform takedowns. FoundersPortal no longer treats a download as assent.
- 17 USC 204 and the cited 512, 47 USC 223a, 15 USC 7001 texts were re-read from Cornell LII. No claim of attorney approval or general enforceability follows from these software changes.
