import type { FunctionDeclaration, ToolRiskTier, ToolRiskMetadata } from '@/services/agent/types';
import { ADDITIONAL_TOOL_RISK_CATALOG } from '@/services/agent/AdditionalToolRiskCatalog';

/**
 * ToolRiskRegistry — Centralized risk classification for all agent tools.
 *
 * Agentic Harness Primitive #2: Tiered Permission System
 *
 * Instead of modifying every individual tool declaration file,
 * this registry provides a single source of truth for risk metadata.
 * DigitalHandshake reads from this registry at runtime to determine
 * whether a tool invocation requires user approval.
 *
 * Classification rules:
 * - 'read': No side effects. Query, list, search, get, recall, check, read.
 * - 'write': Creates or mutates data. Create, save, update, generate, set, inject, export.
 * - 'destructive': Irreversible or high-impact. Delete, rotate, deploy, trigger_signature.
 *
 * Dispatch rejects tools without a central entry or trusted declaration metadata.
 */
export const TOOL_RISK_REGISTRY: Record<string, ToolRiskMetadata> = {
    ...ADDITIONAL_TOOL_RISK_CATALOG,
    download_boardroom_font: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Request a download of an indii bundled font' },
    credential_vault: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Retrieve, store, or delete credentials in the secure vault' },
    multi_platform_autopost: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Queue posts for delivery to selected social platforms' },
    schedule_launch_kit_rollout: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Schedule and queue a validated ReleaseLaunchKit rollout across social platforms' },
    dispatch_community_webhook: { riskTier: 'write', permissionTier: 'plugin', requiresApproval: true, description: 'Send a message to an external community webhook' },
    set_asset_rights: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Change the recorded usage rights for a stored asset' },
    scale_deployment: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Change the node count of a cloud deployment' },
    restart_service: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Restart a cloud compute instance' },
    stage_stripe_payouts: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Stage royalty payout figures and verify Stripe account readiness' },
    blender_live_command: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Run a live command in the connected Blender instance' },
    blender_render_music_video: { riskTier: 'write', permissionTier: 'plugin', requiresApproval: true, description: 'Start a Blender music video render' },

    // =========================================================================
    // READ — No side effects, safe to auto-approve
    // =========================================================================

    // Core / Navigation
    read_history: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_projects: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_organizations: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_files: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    search_files: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_notes: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    save_note: { riskTier: 'write', permissionTier: 'builtin', requiresApproval: false, description: 'Appends a note to the creator\'s own Notes module' },
    save_media_note: { riskTier: 'write', permissionTier: 'builtin', requiresApproval: false, description: 'Attaches stored media to a note in the creator\'s Notes module' },
    report_error: { riskTier: 'write', permissionTier: 'builtin', requiresApproval: false, description: 'Files an error report in the creator\'s own errorReports scope (owner-created, owner-readable)' },
    search_knowledge: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_organization_details: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_studio_assets: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_user_context: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_user_memories: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_user_memory_analytics: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    check_calendar_notifications: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Memory & Knowledge (read)
    recall_memories: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    search_user_memory: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    core_vault_read: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read authoritative facts from Layer 3' },
    core_vault_history: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'View version history of an authoritative fact' },
    captains_log_read: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read operational logs from Layer 4' },
    list_tasks: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'List project tasks' },
    audit_architecture: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Map the agent ecosystem and capabilities' },
    list_trash: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'List items in the user-owned Trash vault' },
    move_to_trash: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Reversibly move an asset or file to the user-owned Trash vault' },
    restore_from_trash: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Restore an item from the Trash vault' },

    // Canvas & Workspace Inspection (read)
    canvas_inspect: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Inspect active agent canvas panels and content' },
    canvas_get_project_canvas: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read and inspect blocks and edges on the Project Canvas' },

    // Post-Mastering Administrative Engine (P3) — stage/query only, never execute
    catalog_query_gaps: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read the administrative task queue (audit gaps and staged drafts)' },
    catalog_stage_registration_payload: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Stage a pre-filled registration payload draft — human confirmation required to execute' },
    catalog_dispatch_split_invitations: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Stage split-sheet signature invitations for human-confirmed dispatch' },

    // Security (read)
    check_api_status: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    scan_content: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    verify_zero_touch_prod: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    check_core_dump_policy: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    audit_workload_isolation: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    audit_permissions: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    generate_security_report: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Maps (read)
    search_places: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_place_details: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_distance_matrix: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Analytics (read)
    execute_bigquery_query: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_table_schema: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_datasets: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    run_cohort_analysis: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Browser (read-only public page extraction)
    web_extract: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read bounded text from a public page in an isolated session; no page actions or login' },

    // Computer (read) — CE-1, ISSUE-1110
    computer_check_permissions: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Preflight macOS Screen Recording / Accessibility permission status' },
    computer_list_apps: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'List running, user-facing applications' },

    // Distribution (read)
    list_timeline_templates: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    list_timelines: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_timeline_status: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    get_release_harness_run: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read saved release harness output' },

    // Music (read)
    verify_metadata_golden: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    verify_mechanical_license: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    query_pro_database: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Brand & Marketing (read)
    analyze_brand_consistency: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    audit_visual_assets: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    analyze_audience: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    track_performance: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },
    analyze_script_structure: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Production (read)
    breakdown_script: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Read-only operation' },

    // Video Editor Bridge (read) — ISSUE-1416
    video_list_renderable_assets: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'List rendered video assets with duration and aspect ratio metadata' },
    video_plan_sequence: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Plan beat-snapped video sequence without rendering' },
    video_plan_chain: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Plan sequential beat-snapped video chain without rendering' },
    video_get_render_status: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Check status of video render job' },

    // =========================================================================
    // WRITE — Creates/mutates data, default tier
    // =========================================================================

    // Core / Navigation
    set_mode: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    update_prompt: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    delegate_task: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    consult_specialist: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Consult specialist via A2A' },
    'a2a:consult': { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'A2A routing call' },
    seat_agent: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Seat agent at boardroom table' },
    unseat_agent: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Remove agent from boardroom table' },
    request_approval: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    agent_negotiate: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    initiate_voice_conversation: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    sync_daw_vision: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    run_final_polish_strike: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Creative
    generate_image: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    batch_edit_images: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    batch_edit_videos: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    update_uploaded_image_metadata: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_video: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_motion_brush: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    extend_video: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    update_keyframe: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    inspect_video_project: { riskTier: 'read', permissionTier: 'core', requiresApproval: false, description: 'Inspect the active video timeline' },
    add_video_clip: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Add a clip to the active video timeline' },
    update_video_clip: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Update a clip on the active video timeline' },
    queue_video_render: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Render the active editor project to the managed local video folder' },
    transcribe_video_project: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Transcribe speech on the active video timeline' },
    get_video_transcript: { riskTier: 'read', permissionTier: 'core', requiresApproval: false, description: 'Read the active video timeline transcript' },
    cut_video_words: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Cut transcript words from the active video timeline (versioned, undoable)' },
    cut_video_ranges: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Cut time ranges from the active video timeline (versioned, undoable)' },
    remove_video_silences: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Remove pauses from the active video timeline (versioned, undoable)' },
    add_video_captions: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Add or remove captions on the active video timeline' },
    export_video_subtitles: { riskTier: 'read', permissionTier: 'core', requiresApproval: false, description: 'Generate SRT or VTT subtitles from the timeline transcript' },
    add_video_effect: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Add a zoom, blur, highlight, box, or arrow to the active video timeline' },
    add_video_title: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Add a title, lower third, or callout to the active video timeline' },
    queue_release_canvas_render: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Queue a specialized release canvas render' },

    // Project
    create_project: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    open_project: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    switch_organization: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    create_organization: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Memory
    save_memory: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    save_user_memory: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    update_user_memory: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    consolidate_user_memories: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    core_vault_write: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Promote fact to Layer 3 authoritative vault' },
    core_vault_supersede: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Update and version an authoritative fact' },
    captains_log_decision: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Log a strategic decision to Layer 4' },
    captains_log_milestone: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Log a project milestone to Layer 4' },
    create_task: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create a new project task' },
    update_task_status: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Update status of a project task' },

    // Social & Marketing
    generate_social_post: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Generate reviewable social copy; no feed or platform post' },
    schedule_content: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    create_campaign_brief: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    dispatch_multi_platform_campaign: { riskTier: 'write', permissionTier: 'core', requiresApproval: true, description: 'Reserves recoupment ledger budget and provisions programmatic ad campaigns across Meta, TikTok, and Google Ads' },
    record_attribution_conversion: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Dispatches deduplicated server-side attribution conversion event across CAPI / Events API / Enhanced Conversions' },
    generate_ad_matrix: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Compiles multi-shape (9:16, 1:1, 4:5, 16:9) HyperFrames ad projects and runs >=9/10 multimodal scoring' },
    assemble_release_launch_kit: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Assembles a validated ReleaseLaunchKit bundling canonical track metadata and coordinated IG/TikTok/Shorts/X launch drafts' },
    compile_release_harness: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Compile and optionally save a release strategy draft' },
    generate_release_identifiers: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Generate ISRC, UPC, catalog identifiers, and ISWC work drafts without store delivery' },
    create_timeline_from_harness: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create a draft timeline from harness output' },
    create_campaign_from_harness: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create a draft campaign brief from harness output' },
    create_identity_protection_profile: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create or draft a creator identity protection profile without granting AI rights' },
    assess_digital_replica_risk: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Assess creator protection readiness without legal advice or filing' },
    classify_replica_incident: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Classify and route suspected AI identity misuse' },
    generate_evidence_packet: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Draft an evidence packet for platform or attorney review' },
    prepare_digital_replica_takedown: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Draft a legal/platform notice only; sending requires user approval outside this tool' },
    review_ai_voice_likeness_clause: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Review contract text for AI voice/likeness risk flags' },
    create_ai_voice_license_terms: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Draft license terms only; does not authorize use' },
    monitor_identity_misuse: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Stage manual identity monitoring; biometric monitoring requires separate approval' },
    escalate_to_attorney: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Prepare attorney escalation packet without contacting counsel automatically' },

    // Brand
    generate_brand_guidelines: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Road Management
    plan_tour_route: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    calculate_tour_budget: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_itinerary: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Publicist
    write_press_release: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_crisis_response: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Timelines
    create_timeline: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    activate_timeline: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    pause_timeline: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    resume_timeline: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    advance_phase: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    adjust_cadence: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Licensing & Legal
    match_sync_licensing_brief: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_beat_lease_contract: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    draft_contract: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_nda: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_split_sheet: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_dmca_takedown: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    contract_generator_and_review_tool: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Generate and review legally compliant, enforceable music industry contracts' },

    // Finance & Royalties
    royalty_distribution_calculator: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Calculate exact deterministic royalty waterfalls and split distributions' },

    // Music & Publishing
    create_music_metadata: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    update_track_metadata: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    scrub_id3_tags: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    inject_splits_to_metadata: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    export_dolby_atmos_stems: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Production & Narrative
    create_call_sheet: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    generate_visual_script: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    format_screenplay: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Commerce
    mockup_merchandise: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    recommend_merch_pricing: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    create_limited_drop_campaign: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Web3
    generate_token_gated_preview: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Security (write — logging and watermarking)
    log_audit_event: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    apply_watermark: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },
    require_biometric_auth: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // Computer (write — CE-1, ISSUE-1110). Screen contents and app launches are sensitive
    // even though they aren't "destructive" in the delete/rotate sense; require approval
    // on first use per docs/COMPUTER_EXECUTION_EXTENSION.md §3.2 and §5.
    computer_screenshot: { riskTier: 'write', permissionTier: 'plugin', requiresApproval: true, description: 'Capture desktop screen contents — sensitive, requires approval' },
    computer_open_app: { riskTier: 'write', permissionTier: 'plugin', requiresApproval: true, description: 'Launch a native application on the host machine' },

    // Verification
    verify_output: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Standard write operation' },

    // =========================================================================
    // DESTRUCTIVE — Irreversible, requires explicit user approval
    // =========================================================================

    // Security
    rotate_credentials: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },
    scan_for_vulnerabilities: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },

    // Memory (destructive)
    deactivate_user_memory: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },

    // Commerce & Web3 (destructive — financial/blockchain impact)
    create_artifact_drop: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },
    deploy_storefront_preview: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Creates persistent Stripe catalog and checkout-preview objects; requires explicit approval' },
    generate_smart_contract: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },
    trace_blockchain_royalty: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },

    // Legal (destructive — initiates legal processes)
    trigger_digital_signature: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Destructive operation requiring explicit user approval' },

    // NOTE: execute_code was retired with the Python sidecar removal (74bca6fbb) and is no
    // longer in TOOL_REGISTRY and has no agent declarations. No agent can invoke it
    // (BaseAgent blocks undeclared tools). DigitalHandshake's getToolRiskMetadata fallback
    // would still classify it destructive/requiresApproval; the ISSUE-1116 dispatch gate
    // only keys on EXPLICIT entries by design, so do not re-add phantom entries here.

    // Computer input control (destructive — CE-2, ISSUE-1111. Controls the real mouse/keyboard.)
    computer_click: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Moves the mouse and clicks on the host desktop — requires explicit user approval' },
    computer_type: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Types text into the currently focused field on the host desktop — requires explicit user approval' },
    computer_key: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Sends a key combo to the host desktop — requires explicit user approval' },
    computer_scroll: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Scrolls on the host desktop — requires explicit user approval' },
    computer_drive: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: 'Autonomously drives the host desktop toward a goal via a screenshot-reason-act loop — requires explicit user approval' },
    update_agent_memory: { riskTier: 'destructive', permissionTier: 'plugin', requiresApproval: true, description: "Permanently modify an agent's system instructions (brain surgery)" },

    // Video Editor Bridge (destructive — billable multi-segment / sequential render) — ISSUE-1416
    video_render_stitch: { riskTier: 'destructive', permissionTier: 'core', requiresApproval: true, description: 'Billable multi-segment video stitch render requiring user approval' },
    video_render_chain: { riskTier: 'destructive', permissionTier: 'core', requiresApproval: true, description: 'Billable sequential video chain render requiring user approval' },

    // =========================================================================
    // WRITE — OpenClaw Gap Tools
    // =========================================================================

    // Canvas A2UI (write — pushes UI content, no destructive side effects)
    canvas_push: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Push visual content to user workspace' },
    canvas_clear: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Clear agent canvas panels' },
    draw_shape: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Draw vector shape on creative canvas' },
    canvas_open_image: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Open image into canvas layer editor' },
    canvas_add_layer: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Add raster layer to canvas layer editor' },
    canvas_set_adjustments: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Apply adjustment patch in canvas layer editor' },
    canvas_export: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Export canvas layer editor doc' },

    // Project Canvas (write — modifies project node canvas)
    canvas_pin_note: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Pin note to Project Canvas' },
    canvas_create_note: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create and place note on Project Canvas' },
    canvas_place_asset: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Place asset on Project Canvas' },
    canvas_create_frame: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create organizational frame on Project Canvas' },
    canvas_suggest_relationship: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Connect blocks with semantic relationship on Project Canvas' },
    canvas_post_recommendation: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Post recommendation block on Project Canvas' },

    // Notifications (write — sends alerts to the user)
    send_notification: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Send notification to user outside app' },

    // Foundational (Artifacts)
    create_artifact: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Create an artifact document to present structured information to the user' },
    boardroom_download_google_font: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Download a public font after the artist shares the live Boardroom browser' },
    multi_replace_file_content: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Modify multiple non-contiguous blocks of text in a single file' },

    // Print Preparation & Upscaling
    prepare_print_file: { riskTier: 'write', permissionTier: 'core', requiresApproval: false, description: 'Prepare artwork for print/DSP delivery with bleed and DPI tagging' },
    get_print_job_status: { riskTier: 'read', permissionTier: 'builtin', requiresApproval: false, description: 'Check status of an asynchronous print preparation job' },
};

/**
 * Get the risk tier for a tool by name.
 * Returns the classified tier, or 'write' as the default if not explicitly mapped.
 */
export function getToolRiskMetadata(toolName: string): ToolRiskMetadata {
    return TOOL_RISK_REGISTRY[toolName] ?? {
        riskTier: 'write',
        permissionTier: 'plugin',
        requiresApproval: true,
        description: 'Unknown tool implicitly treated as high-risk plugin'
    };
}

/** Dispatch only tools with an explicit reviewed classification. */
export function resolveToolRiskMetadata(toolName: string, declaration?: FunctionDeclaration): ToolRiskMetadata | undefined {
    const metadata = TOOL_RISK_REGISTRY[toolName] ?? (declaration?.name === toolName ? declaration.riskMetadata : undefined);
    if (!metadata || !['read', 'write', 'destructive'].includes(metadata.riskTier)
        || !['builtin', 'core', 'plugin'].includes(metadata.permissionTier)
        || typeof metadata.requiresApproval !== 'boolean'
        || (metadata.riskTier === 'destructive' && !metadata.requiresApproval)
        || typeof metadata.description !== 'string' || !metadata.description.trim()) return undefined;
    return metadata;
}

/**
 * Write-tier tools still allowed in a read-only discussion (the Boardroom).
 * Roster tools only change who is seated at the table in the UI — no
 * external system, file, account or spend is touched — and the Boardroom
 * prompt tells the Conductor to use them. Every other non-read tool stays
 * blocked. Keep this list to roster management only.
 */
export const READ_ONLY_DISCUSSION_ROSTER_TOOLS: ReadonlySet<string> = new Set(['seat_agent', 'unseat_agent']);

/** Whether a classified tool may run during a read-only discussion. */
export function isAllowedInReadOnlyDiscussion(toolName: string, metadata: ToolRiskMetadata | undefined): boolean {
    if (!metadata) return false;
    return metadata.riskTier === 'read' || READ_ONLY_DISCUSSION_ROSTER_TOOLS.has(toolName);
}

export function getToolRiskTier(toolName: string): ToolRiskTier {
    return getToolRiskMetadata(toolName).riskTier;
}
