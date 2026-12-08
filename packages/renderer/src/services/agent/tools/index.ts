import { PUBLICIST_TOOLS } from '@/modules/publicist/tools';
import { PublicistTools } from '@/services/agent/tools/PublicistTools';
import { CREATIVE_TOOLS } from '@/modules/creative/tools';
import { DirectorTools } from '@/services/agent/tools/DirectorTools';
import { EditImageWithAnnotationsTool } from '@/services/agent/tools/EditImageWithAnnotationsTool';
import { EditDocumentWithAnnotationsTool } from '@/services/agent/tools/EditDocumentWithAnnotationsTool';
import { VideoTools } from '@/services/agent/tools/VideoTools';
import { MemoryTools } from '@/services/agent/tools/MemoryTools';
import { AnalysisTools } from '@/services/agent/tools/AnalysisTools';
import { FinanceTools } from '@/services/agent/tools/FinanceTools';
import { SocialTools } from '@/services/agent/tools/SocialTools';
import { CoreTools } from '@/services/agent/tools/CoreTools';
import { OrganizationTools } from '@/services/agent/tools/OrganizationTools';
import { StorageTools } from '@/services/agent/tools/StorageTools';
import { KnowledgeTools } from '@/services/agent/tools/KnowledgeTools';
import { ProjectTools } from '@/services/agent/tools/ProjectTools';
import { NavigationTools } from '@/services/agent/tools/NavigationTools';
import { MapsTools } from '@/services/agent/tools/MapsTools';
import { BrandTools } from '@/services/agent/tools/BrandTools';
import { MarketingTools } from '@/services/agent/tools/MarketingTools';
import { RoadTools } from '@/services/agent/tools/RoadTools';
import { SecurityTools } from '@/services/agent/tools/SecurityTools';
import { DevOpsTools } from '@/services/agent/tools/DevOpsTools';
import { DistributionTools } from '@/services/agent/tools/DistributionTools';
import { UniversalTools } from '@/services/agent/tools/UniversalTools';
import { TimelineTools } from '@/services/agent/tools/TimelineTools';
// Previously unregistered tool modules
import { LicensingTools } from '@/services/agent/tools/LicensingTools';
import { LegalTools } from '@/services/agent/tools/LegalTools';
import { MusicTools } from '@/services/agent/tools/MusicTools';
import { PublishingTools } from '@/services/agent/tools/PublishingTools';
import { ProducerTools } from '@/services/agent/tools/ProducerTools';
import { NarrativeTools } from '@/services/agent/tools/NarrativeTools';
import { ScreenwriterTools } from '@/services/agent/tools/ScreenwriterTools';
import { AutonomousTools } from '@/services/agent/tools/AutonomousTools';
import { CommerceTools } from '@/services/agent/tools/CommerceTools';
import { BigQueryTools } from '@/services/agent/tools/BigQueryTools';
import { ComputerTools } from '@/services/agent/tools/ComputerTools';
import { Web3Tools } from '@/services/agent/tools/Web3Tools';
import { CoreVaultTools } from '@/services/agent/tools/CoreVaultTools';
import { CaptainsLogTools } from '@/services/agent/tools/CaptainsLogTools';
import { SqueezerTools } from '@/services/agent/tools/SqueezerTools';
import { HiveTools } from '@/services/agent/tools/HiveTools';
import { CanvasTools } from '@/services/agent/tools/CanvasTools';
import { ProjectCanvasTools } from '@/services/agent/tools/ProjectCanvasTools';
import { NotificationTools } from '@/services/agent/tools/NotificationTools';
import { BugReportTools } from '@/services/agent/tools/BugReportTools';
import { LivingPlanTools } from '@/services/agent/tools/LivingPlanTools';
import { MediaTools } from '@/services/agent/tools/MediaTools';
import { ArtifactTools } from '@/services/agent/tools/ArtifactTools';
import { BoardroomFontTools } from '@/services/agent/tools/BoardroomFontTools';
import { ReleaseHarnessTools } from '@/services/agent/tools/ReleaseHarnessTools';
import { CreatorProtectionTools } from '@/services/agent/tools/CreatorProtectionTools';
import { HarnessTools } from '@/services/agent/tools/HarnessTools';
import { consult_specialist, seat_agent, seat_all_department_heads, unseat_agent, consult_product_skill, list_product_skills } from '@/services/agent/tools/SwarmTools';
import { FoundationalTools } from '@/services/agent/tools/FoundationalTools';
import { BillingTools } from '@/services/agent/tools/BillingTools';
import { EmailTools } from '@/services/agent/tools/EmailTools';
import { McpTools } from '@/services/agent/tools/McpTools';
import { VideoEditingTools } from '@/services/agent/tools/VideoEditingTools';
import { VideoProjectTools } from '@/services/agent/tools/VideoProjectTools';
import { EditorTools } from '@/services/agent/tools/EditorTools';
import { RemoteSupportTools } from '@/services/agent/tools/RemoteSupportTools';
import { TrashTools } from '@/services/agent/tools/TrashTools';
import { FormatFoundryTools } from '@/services/agent/tools/FormatFoundryTools';
import { ArtistDirectiveTools } from '@/services/agent/tools/ArtistDirectiveTools';
import { BlenderTools } from '@/services/agent/tools/BlenderTools';
import { AnyToolFunction } from '@/services/agent/types';

export const TOOL_REGISTRY: Record<string, AnyToolFunction> = {
    ...CoreTools,
    ...UniversalTools,
    ...BillingTools,
    ...ArtistDirectiveTools,
    consult_specialist,
    consult_product_skill,
    list_product_skills,
    seat_agent,
    seat_all_department_heads,
    unseat_agent,
    ...DirectorTools,
    edit_image_with_annotations: EditImageWithAnnotationsTool.execute,
    edit_document_with_annotations: EditDocumentWithAnnotationsTool.execute,
    ...VideoTools,
    ...CREATIVE_TOOLS,
    ...MemoryTools,
    ...AnalysisTools,
    ...SocialTools,
    ...OrganizationTools,
    ...StorageTools,
    ...KnowledgeTools,
    ...ProjectTools,
    ...NavigationTools,
    ...MapsTools,
    ...BrandTools,
    ...MarketingTools,
    ...RoadTools,
    ...SecurityTools,
    ...DevOpsTools,
    ...PUBLICIST_TOOLS,
    ...PublicistTools,
    ...FinanceTools,
    ...DistributionTools,
    ...TimelineTools,
    // Domain specialists
    ...LicensingTools,
    ...LegalTools,
    ...MusicTools,
    ...PublishingTools,
    ...ProducerTools,
    ...NarrativeTools,
    ...ScreenwriterTools,
    ...AutonomousTools,
    ...CommerceTools,
    ...BigQueryTools,
    ...ComputerTools,
    ...Web3Tools,
    // Memory Architecture Layer 3 & 4
    ...CoreVaultTools,
    ...CaptainsLogTools,
    // Memory Architecture Layer 1 & 2
    ...SqueezerTools,
    ...HiveTools,
    // A2UI + Notifications (OpenClaw gaps)
    ...CanvasTools,
    ...ProjectCanvasTools,
    ...NotificationTools,
    // Bug Reporting
    ...BugReportTools,
    // Living Plans
    ...LivingPlanTools,
    ...MediaTools,
    ...ArtifactTools,
    ...BoardroomFontTools,
    ...FoundationalTools,
    ...ReleaseHarnessTools,
    ...CreatorProtectionTools,
    ...HarnessTools,
    ...EmailTools,
    ...McpTools,
    // Must follow McpTools: queue_video_render is the canonical local editor
    // renderer; the remote release-canvas MCP tool has its own explicit name.
    ...VideoProjectTools,
    ...VideoEditingTools,
    ...EditorTools,
    ...RemoteSupportTools,
    ...TrashTools,
    ...FormatFoundryTools,
    ...BlenderTools,
};


export const BASE_TOOLS = `
AVAILABLE TOOLS:
1. set_mode(mode: string) - Switch studio mode.
2. update_prompt(text: string, aspectRatio?: string) - Stage an editable Image Studio draft from an assigned Boardroom Creative mission.
3. generate_image(prompt: string, style?: string, width?: number, height?: number, sourceImages?: string[], referenceAssetIndex?: number, uploadedImageIndex?: number) - Generate images.
4. update_uploaded_image_metadata(uploadedImageIndex: number, category?: string, tags?: string[], subject?: string) - Update metadata for an uploaded image.
5. read_history() - Read recent chat history.
6. batch_edit_images(prompt: string, imageIndices?: number[]) - Edit uploaded images with an instruction.
7. batch_edit_videos(prompt: string, videoIndices?: number[]) - Edit/Grade uploaded videos with an instruction.
8. create_project(name: string, type: string) - Create a new project.
9. list_projects() - List all projects.
10. search_knowledge(query: string) - Search the knowledge base.
11. open_project(projectId: string) - Open a specific project.
12. delegate_task(targetAgentId: string, task: string) - Delegate to specialized agent. VALID AGENT IDs: \${VALID_AGENT_IDS_LIST}. Using any other ID will fail.
13. generate_video(prompt: string, image?: string, duration?: number) - Generate video.
13b. animate_still(imageUrl, preset?, intensity?, durationSec?, resolution?) - Deterministic camera move over a still (dolly/pan/tilt/ken-burns, 4s default). No generative model, no token cost. Renders through the standard video render contract + records a motion_clip history item and H1 version.
14. generate_motion_brush(image: string, mask: string, prompt?: string) - Motion brush animation.
15. analyze_audio(audio: string) - Analyze audio file.
16. get_studio_assets(query?: string, limit?: number, type?: 'image'|'video') - Search and retrieve specific assets from the Creative Studio history.
16. analyze_contract(file_data: string, mime_type: string) - Analyze contract.
17. generate_social_post(platform: string, topic: string, tone: string) - Generate social post.
18. save_memory(content: string, type?: 'fact' | 'summary' | 'rule' | 'preference') - Save to long-term memory and return its reference.
19. recall_memories(query: string) - Search long-term memory.
20. verify_output(goal: string, content: string) - Critique generated content.
21. request_approval(content: string) - Pause and ask user for approval.
22. write_press_release(headline: string, company_name: string, key_points: string[], contact_info: string) - Write a press release.
23. generate_crisis_response(issue: string, sentiment: string, platform: string) - Generate crisis response.
24. extend_video(videoUrl: string, direction: string, frame: number) - Extend video (direction: 'forwards' or 'backwards').
25. update_keyframe(clipId: string, property: string, frame: number, value: number, easing: string) - Add or update a keyframe.
26. create_performance_video(masterAsset: CanonicalMasterReference, artistImageUrl?: string, artistDescription?: string, style?: string, aspectRatio?: string, sceneCount?: number) - Generate a beat-synced performance music video from a verified canonical master and AI artist.
26b. video_list_renderable_assets(aspectRatio?, minDuration?) - List user's finished video assets with duration and aspect ratio metadata.
26c. video_plan_sequence(assetIds, bpm?, beatSnapped?, aspectRatio?, transitionDurationSeconds?) - Compose an ordered multi-clip sequence with dramatic beat snapping (no render, no cost).
26d. video_render_stitch(planId?, assetIds?, projectId?, aspectRatio?) - Billable render submission for an approved beat-snapped sequence plan.
26e. video_get_render_status(renderId) - Query honest rendering and progress status for an active stitch job.
27. list_organizations() - List all organizations.
27. switch_organization(orgId: string) - Switch to a different organization.
28. create_organization(name: string) - Create a new organization.
29. get_organization_details() - Get details of current organization.
30. invite_team_member(email: string, role: string) - Invite a new member to the current organization.
31. update_member_role(userId: string, role: string) - Update a team member's role.
32. remove_team_member(userId: string) - Remove a member from the organization.
33. list_team_members() - List all members of the current organization.
34. list_files(limit?: number, type?: string, source?: string) - List stored assets across generated gallery, brand assets, reference images, or recent uploads.
31. search_files(query: string, type?: string) - Search files across gallery, brand assets, reference images, and uploads.
32. search_places(query: string, type?: string) - Search for real-world places (venues, hotels) via Google Maps.
33. get_place_details(place_id: string) - Get address, phone, and reviews for a specific place.
34. get_distance_matrix(origins: string[], destinations: string[]) - Calculate travel time and distance between locations.
35. analyze_brand_consistency(content: string, type: string) - Analyze brand consistency.
36. generate_brand_guidelines(name: string, values: string[]) - Generate brand guidelines.
37. audit_visual_assets(assets: string[]) - Audit visual assets.
37b. set_brand_palette(colors: string[], aestheticStyle?: string, reason?: string) - Universally set artist brand colors, cascading immediately to store, CSS variables, Artist Master Directive, and UI.
37c. get_brand_identity() - Retrieve current brand colors, fonts, aesthetic style, and visual identity.
37d. update_brand_color(from: string, to: string) - Rename or update an existing brand color with automatic cascade.
38. create_campaign_brief(product: string, goal: string) - Create marketing campaign brief.
39. analyze_audience(platform: string) - Analyze target audience.
40. schedule_content(posts: any[]) - Create content schedule.
41. plan_tour_route(locations?: string[], start_location?: string, end_location?: string, stops?: string[], timeframe?: string) - Plan tour route.
42. calculate_tour_budget(days?: number, crew?: number, crew_size?: number, duration_days?: number, accommodation_level?: string) - Calculate tour budget.
43. generate_itinerary(route?: any, city?: string, date?: string, venue?: string, show_time?: string) - Generate daily itinerary.
44. audit_permissions(project_id?: string) - Audit security permissions.
45. scan_for_vulnerabilities(scope: string) - Scan for vulnerabilities.
46. track_performance(campaignId: string) - Track campaign performance.
47. check_api_status(api_name: string) - Check API status.
48. scan_content(text: string) - Scan content for sensitive data.
49. rotate_credentials(service_name: string) - Rotate credentials.
50. verify_zero_touch_prod(service_name: string) - Verify zero-touch prod.
51. save_user_memory(content: string, category?: string) - Save to user's persistent memory across all sessions.
52. search_user_memory(query: string, categories?: string[], limit?: number) - Answer from recent active memories. Limit 1–500, default 500. Recent insights are included only without a category filter.
53. get_user_context() - Get aggregated user context summary (preferences, goals, key facts).
54. list_user_memories(categories?: string[], limit?: number) - List recent active memories. Limit 1–500, default 20.
58. consolidate_user_memories() - Consolidate user memories to reduce redundancy.
59. create_timeline(goal, domain, durationWeeks, startDate, templateId?, platforms?, assetStrategy?) - Create a progressive multi-phase campaign timeline.
60. list_timelines(status?) - List all progressive campaign timelines.
62. get_timeline_status(timelineId) - Get detailed timeline progress.
63. activate_timeline(timelineId) - Activate a draft timeline.
64. pause_timeline(timelineId) - Pause an active timeline.
65. resume_timeline(timelineId) - Resume a paused timeline.
66. advance_phase(timelineId) - Skip to the next phase.
67. adjust_cadence(timelineId, phaseId, cadence) - Change posting frequency mid-campaign.
68. list_timeline_templates() - List available progressive campaign templates.
68A. compile_release_harness(projectId?, trackId?, title?, artistName?, genre?, releaseDate?, selectedStores?, primaryGoal?, save?) - Compile song DNA, artist memory, and DDEX readiness into a release strategy draft.
68B. generate_release_identifiers(title?, artistName?, needsIsrc?, needsUpc?, needsIswcWorkDraft?, needsCatalogNumber?) - Generate ISRC, UPC, catalog number, and an ISWC work draft without fabricating an official ISWC or delivering to stores.
68C. assess_digital_replica_risk(artistName?, legalName?, state?, workTitle?, isrc?, upc?, iswc?, save?) - Assess creator protection readiness and digital replica risk without giving legal advice.
68D. classify_replica_incident(description, suspectedUrl?, platform?, nonconsensualIntimateImagery?, save?) - Classify suspected voice clone, likeness, impersonation, copyright, or TAKE IT DOWN incident.
68E. generate_evidence_packet(workTitle?, isrc?, upc?, iswc?, evidenceRefs?, save?) - Draft a creator protection evidence packet for platform or attorney review.
68F. prepare_digital_replica_takedown(description, suspectedUrl?, platform?, originalWorkTitle?, rightsholderName?, save?) - Draft a takedown packet; does not send notices.
68G. review_ai_voice_likeness_clause(contractText) - Flag AI voice, likeness, digital replica, synthetic performance, and model-training contract clauses.
--- LICENSING & LEGAL ---
69. match_sync_licensing_brief(briefDescription: string, mood: string, targetBpm: number) - Match catalog tracks to a sync licensing brief using mood/BPM scoring.
70. generate_beat_lease_contract(beatTitle, producerName, buyerName, leaseType, price) - Generate a beat lease agreement (Exclusive or Non-Exclusive).
71. draft_contract(type, parties, terms) - Draft a general music industry contract.
72. generate_nda(partyA, partyB, purpose, duration) - Generate a Non-Disclosure Agreement.
73. generate_dmca_takedown(infringingUrl, contentDescription, ownerName) - Generate a DMCA takedown notice.
74. verify_mechanical_license(isrc, territory) - Verify mechanical license coverage for a track.
--- MUSIC & PUBLISHING ---
75. create_music_metadata(trackTitle, artistName, genre, bpm, key, mood, isrc) - Create standardized music metadata.
76. verify_metadata_golden(trackId) - Verify metadata completeness against golden standard.
77. update_track_metadata(trackId, updates) - Update track metadata fields.
78. scrub_id3_tags(fileUrl) - Scrub and standardize ID3 tags on an audio file.
79. inject_splits_to_metadata(trackId, splits) - Inject royalty split data into track metadata.
80. exported_dolby_atmos_stems(trackId, format) - Export stems for Dolby Atmos spatial audio.
81. query_pro_database(songTitle, composer, pro) - Query a Performing Rights Organization database.
--- PRODUCTION & NARRATIVE ---
82. create_call_sheet(projectName, date, location, crew, talent) - Create a production call sheet.
83. breakdown_script(scriptText) - Break down a script into production elements.
84. generate_visual_script(concept, scenes, style) - Generate a visual narrative script.
85. format_screenplay(storyOutline, genre) - Format a screenplay from an outline.
86. analyze_script_structure(scriptText) - Analyze script structure and pacing.
--- COMMERCE & WEB3 ---
87. create_artifact_drop(title, description, priceUsd, artworkUrl, audioUrl?, licenseType) - Save an unpublished artifact-drop draft. No purchase URL, accepted license, inventory, payment, or fulfillment is created.
88. mockup_merchandise(productType, designUrl, colorway, artworkUrl?, scene?, aspectRatio?) - Generate merchandise mockups. With artworkUrl: artwork-faithful mockup via MockupService (artwork passed as image reference with a fidelity-locked template; tee/hoodie/vinyl/poster/cassette/cd) + H1 version record. Without: text-described preview.
89. deploy_storefront_preview(campaignName, items, shippingAllowedCountries?, automaticTax?, idempotencyKey?) - Create an itemized Stripe checkout preview from priced SKU/title/currency/quantity/stock/tax/shipping/fulfillment data. This does not deploy a public storefront or fulfillment system.
90. recommend_merch_pricing(productType, cost, targetMargin) - Recommend merchandise pricing based on market data.
91. create_limited_drop_campaign(dropName, productId or productIds, releaseDate, notifyFans?) - Save a limited-drop draft. Notification setup is reported separately and the tool never claims the drop is live.
92. generate_smart_contract(type, parties, terms) - Generate a Web3 smart contract (ERC-721 / ERC-1155).
93. trace_blockchain_royalty(tokenId, chain) - Trace on-chain royalty history for a token.
94. generate_token_gated_preview(assetId, tokenContract) - Check token-gated preview availability (currently unavailable until verification and protected delivery are deployed).
--- ANALYTICS & WEB RESEARCH ---
95. execute_bigquery_query(sql, projectId) - Execute a BigQuery SQL query for revenue analytics.
96. get_table_schema(dataset, table) - Get BigQuery table schema.
97. list_datasets(projectId) - List available BigQuery datasets.
98. run_cohort_analysis(metric, cohortType, dateRange) - Run a user/fan cohort analysis.
99. web_extract(url) - Read bounded text from a public web page in an isolated desktop session. Read-only; no login or page actions.
--- CANVAS (A2UI - DETERMINISTIC UI VECTOR DRAWING) ---
102. canvas_push(type, title, data, agentId?) - Push structured visual content (chart/table/card/markdown) to the user's workspace canvas.
103. canvas_clear() - Clear all agent-pushed canvas panels.
104. draw_shape(shapeType, x, y, width?, height?, radius?, color?, fill?, stroke?, zIndex?, label?) - Draw deterministic UI vector shapes (rect, circle, line, text). NOT for Autonomous media generation.
104b. canvas_open_image(imageIndex) - Open a gallery image into the non-destructive layer editor, returns docId.
104c. canvas_add_layer(docId, imageIndex) - Add a raster layer from a gallery item to the open doc.
104d. canvas_set_adjustments(docId, layerId, adjustments) - Merge an adjustment patch (brightness/contrast/saturation/hue/temperature/exposure/blur/vignette) over the neutral stack.
104e. canvas_export(docId?, format?, scale?) - Export the open layer doc as a raster PNG/JPEG history item + URL.
--- NOTIFICATIONS ---
105. send_notification(title, body, urgency?, action_url?) - Send a notification (info/warning/critical) to the user outside the app.
106. propose_plan(draft: object) - Propose a structured living plan for a career goal or release.
107. refine_plan(planId: string, updates: object) - Refine an existing plan draft.
109. get_plan(planId: string) - Get details of a specific plan.
110. resize_image_for_socials(imageUrl: string, platforms?: string[]) - Resize image for TikTok, Instagram, YouTube, etc. using Autonomous outpainting.
110b. export_platform_assets(masterUrl: string, platforms?: string[], fit?: 'cover' | 'contain-blur-pad', download?: boolean) - Deterministically export a master image into platform dimensions (Spotify 3000x3000, Stories, YouTube, X, Facebook) from the PLATFORM_DIMENSIONS registry. No AI, no outpainting. Returns per-platform assets + downloadable zip.
111. analyze_audio_dna(audioUrl: string) - Extract BPM, Key, Mood, Genre, and Energy from an audio file.
--- FEEDBACK ---
112. report_bug(title: string, description: string, stepsToReproduce?: string, expectedBehavior?: string, actualBehavior?: string, severity?: string, module?: string, errorMessage?: string) - Report a bug or issue. Use when user describes something broken, crashing, or not working.
113. request_feature(title: string, description: string, useCase?: string, priority?: string, category?: string, module?: string) - Capture a feature request or product idea. Use when user suggests new functionality, improvements, or says "it would be cool if...".
114. edit_image_with_annotations(imageId: string, imageUrl: string, annotations: object[], colorPrompts?: object, maskData?: string) - Edit an image using spatial annotations (circles), a source URL/data URI, color-coded instructions, and an optional PNG mask.
115. edit_document_with_annotations(documentId: string, annotations: object[], globalInstruction?: string) - Edit a document (PDF/Text) using specific area highlights or sticky notes with instructions.
--- BILLING & COST CONTROL ---
116. check_budget_status() - Check current daily/monthly budget remaining and test mode status. REQUIRED before expensive operations.
117. estimate_cost(operation_type: 'video'|'image'|'agent_stream', duration_seconds?: number, model?: 'fast'|'pro', image_count?: number) - Estimate cost before operation. Must return willFit=true before proceeding.
--- FOUNDATIONAL (ADMIN & MEMORY) ---
118. audit_architecture() - Map the agent ecosystem and capabilities.
119. update_agent_memory(agentId: string, action: 'add'|'remove', knowledge: string) - Permanently update an agent's procedural instructions.
120. create_artifact(filename: string, content: string, artifactType?: string, requestFeedback?: boolean) - Create an artifact document to present structured information to the user.
121. multi_replace_file_content(targetFile: string, instruction: string, description: string, replacementChunks: array) - Modify multiple non-contiguous blocks of text in a single file.
122. consult_product_skill(skillName: string, query?: string) - Load and consult an authoritative Conductor product playbook (e.g. digital_distribution, legal_affairs, release_strategy).
123. list_product_skills() - Discover all available hermetically bundled Conductor playbooks.
124. read_artist_directive(sectionKey?: string) - Inspect the living Artist Master Directive (supreme overrides, sonic specs, legal red lines, brand rules, release protocols).
125. refine_artist_directive(sectionKey: string, ruleOrContent: string, action: 'add_rule'|'remove_rule'|'set_content', reason?: string) - Autonomously refine or append rules to the living Artist Master Directive based on artist interaction.
--- EMAIL ---
271. list_email_accounts() - List connected email accounts for the user.
272. read_emails(provider: string, forceSync?: boolean, maxResults?: number) - Read recent emails from a connected provider (e.g. 'gmail').
273. send_email(accountId: string, to: string, subject: string, body: string) - Send an email from a connected account.
274. reply_to_email(accountId: string, to: string, subject: string, body: string, threadId: string, inReplyTo: string) - Reply to an existing email thread.
--- HEADLESS CREATIVE & SOCIAL DERIVATIVES ---
275. composite_image_typography(imageUrl: string, text: string, position?: string, style?: string, fontSize?: number) - Headlessly composite text, captions, sayings, or branding onto an image without requiring an active DOM window.
276. export_social_derivatives(imageUrl: string, formats?: string[]) - Headlessly batch crop and scale a master image into all standard social formats (9:16 Story, 1:1 Square, 4:5 Portrait, 16:9 Landscape).
`;
