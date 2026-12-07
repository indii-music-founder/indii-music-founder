/**
 * Memory Dashboard (Always-On Memory Agent)
 *
 * Main module component for browsing, querying, and managing the always-on memory system.
 * Provides a feed of memories, insight cards, ingest panel, query panel, and engine controls.
 */

// The code lives in ./MemoryDashboard/ (split by scripts/codemods/split-module.mjs to keep
// files under the line budget). This file keeps the module's public API.
export { default } from '@/modules/memory/MemoryDashboard/part1';
