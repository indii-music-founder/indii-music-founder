# Agent System Architecture & Expert Knowledge Base

**Last Updated:** 2025-12-24
**Author:** Lead Engineer (Antigravity/Gemini 3 Pro)

## 1. System Overview: The A2A Swarm Protocol

The **indii** agent system has evolved from a Hub-and-Spoke model into a decentralized **A2A (Agent-to-Agent) Swarm**, designed for autonomous collaboration and technical execution.

* **The Swarm (Decentralized)**: 20 specialized agents (Legal, Music, Merch, etc.) that can delegate tasks directly to each other without a central orchestrator.
* **Foundational Skills (The Bedrock)**:
    * **Audit Skill**: Scans the ecosystem to discover and index agent capabilities in real-time.
    * **Memory Skill**: Allows agents to persist procedural knowledge and user preferences across sessions via "Brain Surgery" on their instructions.
* **Capability Registry**: A system-wide `agents/capability_registry.json` that maps agents to their functional tools, preventing redundancy and enabling discovery.
* **The Memory/Context Layer**: Powered by the **Gemini File Search API**, providing native RAG capabilities with long-context awareness.
* **The Technical Core**: Every agent is seeded with functional Python tools (e.g., Margin Calculators, Split Sheets) for verifiable business operations.

## 2. Core Components

### 2.1. AgentService (The Orchestrator)

* **Location**: `src/services/agent/AgentService.ts`
* **Responsibility**:
  * Maintains the chat loop and history (`useStore`).
  * Injects global context (Brand Kit, User Profile).
  * **Dynamic Persona Detection**: Automatically switches persona (Director, Musician, etc.) based on the active project type.
  * **Delegation**: Uses `delegate_task` to hand off sub-problems to specialists.
* **Key Implementation Detail**:
  * Uses `AI.generateContentStream` for responsive UI.
  * **Critical Fix**: Handles fallback to unary `AI.generateContent` safely (using `res.text()` method, not property).

### 2.2. BaseAgent (The Blueprint)

* **Location**: `packages/renderer/src/services/agent/BaseAgent.ts`
* **Role**: Abstract base class for all specialists.
* **Features**:
  * **`execute(task, context)`**: Standard entry point.
  * **`tools`**: Abstract property for defining JSON schemas for AI function calling.
  * **`functions`**: Protected map of implementation logic matching tool names.
  * **Automatic Function Routing**: The `execute` method automatically detects `functionCalls` from the AI response, executes the matching function from `this.functions`, and returns the result.

### 2.3. AgentRegistry

* **Location**: `src/services/agent/registry.ts`
* **Role**: Singleton registry pattern.
* **Usage**:
  * Agents register themselves at startup (`AgentService` constructor).
  * Allows lookup by `id` (e.g., 'legal', 'marketing').
  * Provides `listCapabilities()` for the Orchestrator to know who is available.

## 3. Tooling & Function Calling Standard

We use the Google Generative AI SDK's function calling capability.

### 3.1. Defining a Tool

Tools are defined in the `tools` array of a specialist.

```typescript
tools = [{
    functionDeclarations: [{
        name: "tool_name",
        description: "What it does",
        parameters: {
            type: "OBJECT",
            properties: {
                arg1: { type: "STRING", description: "..." }
            },
            required: ["arg1"]
        }
    }]
}];
```

### 3.2. Implementing Logic

Logic is implemented in the `functions` map within the agent's constructor. **Crucially, for production, we do not mock these.** We use recursive AI calls, external APIs, or rigorous logic.

```typescript
constructor() {
    super();
    this.functions = {
        analyze_contract: async (args) => {
            // REAL IMPLEMENTATION: Call AI for analysis
            const response = await AI.generateContent({ ... });
            return AI.parseJSON(response.text());
        }
    };
}
```

## 4. RAG & Knowledge Management (File Search API)

We have migrated from the legacy Corpus/AQA system to the **Gemini File Search API**. This provides a more robust, "native" RAG experience.

### 4.1. GeminiRetrievalService

* **Location**: `src/services/rag/GeminiRetrievalService.ts`
* **Mechanism**:
    1. **Upload**: Files are uploaded to the Gemini Files API (`/upload/v1beta/files`).
    2. **Indexing**: Files are imported into a managed `FileSearchStore`.
    3. **Querying**: The agent uses the `fileSearch` tool in its `generateContent` payload to search the store.
* **Advantages**:
  * **Long Context**: Seamlessly handles documents that exceed standard token limits.
  * **Zero Management**: No manual vector database indexing required; Gemini handles retrieved context internally.

## 5. Critical Learnings & "Gotchas"

1. **Model Policy (CRITICAL)**: Only Gemini 3 models are allowed. Usage of Gemini 1.5, 2.0, or legacy pro models will trigger a runtime validation crash (see `src/core/config/ai-models.ts`).
2. **SDK Response Handling**: The Google AI SDK `GenerateContentResult` object exposes text via a **method** `response.text()`, not a property.
3. **Tool Hallucinations**: The Orchestrator can hallucinate agent names.
    * **Fix**: Strictly typed `agent_id` in `delegate_task` and listed valid IDs in the description.
4. **File States**: After uploading a file, you must poll the Files API until the state is `ACTIVE` before it can be used for generation or imported into a search store.

## 6. Future Roadmap

1. **Persistent Knowledge Ecosystem**: Deepening integration between Firestore-stored user data and the Gemini File Search stores.
2. **Multi-Store Management**: Moving from a single "default" store to project-specific search stores for tighter context isolation.
3. **Agentic Workflows (Mastra)**: Integrating `@mastra/core` for complex, multi-step agent graphs and state management.
4. **Unified Multimodal RAG**: Expanding retrieval to support image and video context natively.

## 7. Core Foundational Skills (Administrative Utilities)

The system includes two core administrative utilities for managing the local agent ecosystem:

### 7.1. State Mapping and Routing (Audit Skill)
* **Location**: `agents/foundational/audit_skill/`
* **Utility**: Executes `scan_directory.py` to map the agent structure and tool directories.
* **Purpose**: Prevents redundant tool creation and defines routing for new composable sub-skills.

### 7.2. Persistent State Modification (Memory Skill)
* **Location**: `agents/foundational/memory_skill/`
* **Utility**: Executes `update_knowledge.py` to modify agent instruction files (`.md`).
* **Purpose**: Enforces persistent memory, updates preferences, and ensures compounding system intelligence.
