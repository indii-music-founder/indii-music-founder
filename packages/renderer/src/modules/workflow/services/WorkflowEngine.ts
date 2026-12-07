import {
    CustomNode,
    CustomEdge,
    DepartmentNodeData,
    LogicNodeData,
    InputNodeData,
    SubgraphNodeData,
    Status,
    SavedWorkflow,
    WorkflowRunOptions
} from '@/modules/workflow/types';
import { logger } from '@/utils/logger';
import { executeDepartmentNode } from '@/modules/workflow/services/departmentNodes';

export { workflowCanonicalMaster } from '@/modules/workflow/services/departmentNodes';

interface ExecutionTask {
    nodeId: string;
    inputs: Record<string, unknown>;
    /** For Router nodes: which outgoing handle triggered this task */
    sourceHandle?: string;
}

/**
 * Deterministic Content-Addressable Cache Key Generator (ComfyUI Memoization).
 * Generates a stable hash-like key across node configuration, job type,
 * prompt content, and incoming data inputs.
 */
function computeNodeCacheKey(
    nodeId: string,
    nodeType: string,
    jobId: string | undefined,
    prompt: string | undefined,
    inputs: Record<string, unknown>,
    config?: Record<string, unknown>
): string {
    const serializedInputs = Object.keys(inputs)
        .sort()
        .map(k => `${k}:${typeof inputs[k] === 'object' ? JSON.stringify(inputs[k]) : String(inputs[k])}`)
        .join('|');
    const serializedConfig = config ? JSON.stringify(config) : '';
    return `${nodeType}::${jobId || 'default'}::${prompt || ''}::${serializedConfig}::${serializedInputs}`;
}

export class WorkflowEngine {
    private nodes: CustomNode[];
    private edges: CustomEdge[];
    private executionQueue: ExecutionTask[] = [];
    private results: Map<string, unknown> = new Map();
    private isRunning: boolean = false;
    private setNodes: (nodes: CustomNode[] | ((nodes: CustomNode[]) => CustomNode[])) => void;
    /** Shared blackboard for Variables nodes */
    private blackboard: Map<string, unknown> = new Map();
    /** Gatekeeper pause callbacks: nodeId → resolve function */
    private approvalCallbacks: Map<string, (approved: boolean) => void> = new Map();
    /** Defense-in-depth: track execution counts to prevent infinite loops */
    private visitCounts: Map<string, number> = new Map();
    /** Content-Addressable Execution Cache (ComfyUI-Style Memoization) */
    private executionCache: Map<string, unknown> = new Map();

    constructor(
        nodes: CustomNode[],
        edges: CustomEdge[],
        setNodes: (nodes: CustomNode[] | ((nodes: CustomNode[]) => CustomNode[])) => void
    ) {
        this.nodes = nodes;
        this.edges = edges;
        this.setNodes = setNodes;
    }

    // -----------------------------------------------------------------------
    // Public
    // -----------------------------------------------------------------------

    /**
     * Executes the workflow.
     * Supports optional ComfyUI-style run options:
     * - `bypassCache`: Forces fresh recomputation of all nodes
     * - `targetNodeIds`: Computes only the upstream dependency subgraph required for targets
     * - `callbacks`: Granular node lifecycle progress and state streaming
     */
    public async run(options?: WorkflowRunOptions): Promise<Map<string, unknown>> {
        if (this.isRunning) return this.results;
        this.isRunning = true;
        this.results.clear();
        this.blackboard.clear();
        this.visitCounts.clear();
        this.executionQueue = [];

        if (options?.bypassCache) {
            this.executionCache.clear();
        }

        try {
            // 1. Identify start nodes (input nodes or nodes with 0 incoming data edges)
            const incomingEdgeTargets = new Set(this.edges.map(e => e.target));
            let startNodes = this.nodes.filter(n => n.type === 'inputNode');
            if (startNodes.length === 0) {
                startNodes = this.nodes.filter(n => !incomingEdgeTargets.has(n.id));
            }

            for (const node of startNodes) {
                const prompt = node.type === 'inputNode'
                    ? (node.data as InputNodeData).prompt
                    : ('prompt' in node.data ? String(node.data.prompt || '') : '');
                this.executionQueue.push({
                    nodeId: node.id,
                    inputs: { prompt },
                });
            }

            while (this.executionQueue.length > 0) {
                const task = this.executionQueue.shift()!;
                await this.executeNode(task, options);
            }

            options?.callbacks?.onWorkflowComplete?.(this.results);
            return this.results;
        } finally {
            this.isRunning = false;
        }
    }

    /** Clear memoized node cache manually (e.g. on new project load) */
    public clearCache(): void {
        this.executionCache.clear();
    }

    /** Resolve a pending Gatekeeper node. Call from the UI approve/reject buttons. */
    public resolveGatekeeper(nodeId: string, approved: boolean) {
        const cb = this.approvalCallbacks.get(nodeId);
        if (cb) {
            this.approvalCallbacks.delete(nodeId);
            cb(approved);
        }
    }

    public async saveWorkflow(
        id: string,
        name: string,
        description: string,
        viewport: { x: number; y: number; zoom: number }
    ): Promise<void> {
        const { getWorkflowFromStorage, saveWorkflowToStorage } = await import('@/services/storage/repository');

        const existingWorkflow = await getWorkflowFromStorage(id) as unknown as SavedWorkflow | undefined;

        await saveWorkflowToStorage({
            id,
            name,
            description,
            nodes: this.nodes,
            edges: this.edges,
            viewport,
            createdAt: existingWorkflow?.createdAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        });
    }

    public async loadWorkflow(id: string): Promise<SavedWorkflow | null> {
        const { getWorkflowFromStorage } = await import('@/services/storage/repository');
        const data = await getWorkflowFromStorage(id) as unknown as SavedWorkflow | undefined;
        if (data) {
            this.nodes = data.nodes;
            this.edges = data.edges;
            this.setNodes([...this.nodes]);
            return data;
        }
        return null;
    }

    // -----------------------------------------------------------------------
    // Private — execution pipeline
    // -----------------------------------------------------------------------

    private async executeNode(task: ExecutionTask, options?: WorkflowRunOptions) {
        const node = this.nodes.find(n => n.id === task.nodeId);
        if (!node) return;

        const count = (this.visitCounts.get(node.id) || 0) + 1;
        this.visitCounts.set(node.id, count);

        if (count > 25) {
            const cycleErr = 'Cycle detected: Node executed too many times.';
            this.updateNodeStatus(node.id, Status.ERROR, cycleErr);
            options?.callbacks?.onNodeError?.(node.id, cycleErr);
            return;
        }

        const jobId = 'selectedJobId' in node.data
            ? (node.data as DepartmentNodeData).selectedJobId
            : ('jobId' in node.data ? (node.data as LogicNodeData).jobId : undefined);
        const prompt = 'prompt' in node.data ? String(node.data.prompt || '') : undefined;
        const config = 'config' in node.data ? (node.data as LogicNodeData).config : undefined;

        // ComfyUI-style Content-Addressable Cache Check
        // Logic nodes and interactive gatekeepers bypass caching by design.
        const canCache = node.type !== 'logicNode' && !options?.bypassCache;
        const cacheKey = canCache ? computeNodeCacheKey(node.id, node.type, jobId, prompt, task.inputs, config) : '';

        if (canCache && this.executionCache.has(cacheKey)) {
            const cachedOutput = this.executionCache.get(cacheKey);
            this.results.set(node.id, cachedOutput);
            this.updateNodeStatus(node.id, Status.DONE, cachedOutput);
            options?.callbacks?.onNodeComplete?.(node.id, cachedOutput, true);
            this.enqueueDownstream(node.id, cachedOutput);
            return;
        }

        this.updateNodeStatus(node.id, Status.WORKING);
        options?.callbacks?.onNodeStart?.(node.id, ('departmentName' in node.data ? node.data.departmentName : node.type));

        try {
            let output: unknown = null;
            let routerHandle: string | undefined;

            switch (node.type) {
                case 'inputNode':
                    output = task.inputs.prompt;
                    break;

                case 'outputNode': {
                    const failedUpstream = this.edges
                        .filter(e => e.target === node.id)
                        .map(e => this.nodes.find(n => n.id === e.source))
                        .filter((src): src is CustomNode => Boolean(src && src.data?.status === Status.ERROR));
                    if (failedUpstream.length > 0) {
                        const failedNames = failedUpstream
                            .map(src => ('departmentName' in src.data ? src.data.departmentName : src.id))
                            .join(', ');
                        throw new Error(`Upstream branch failed (${failedNames}); workflow output incomplete.`);
                    }
                    output = task.inputs.data;
                    break;
                }

                case 'departmentNode':
                    output = await executeDepartmentNode(node, task.inputs, options);
                    break;

                case 'logicNode': {
                    const res = await this.executeLogicNode(node, task.inputs);
                    output = res.output;
                    routerHandle = res.handle;
                    break;
                }

                case 'subgraphNode': {
                    const subgraphData = node.data as SubgraphNodeData;
                    if (subgraphData.subgraph?.nodes?.length) {
                        const startNode = subgraphData.subgraph.nodes.find(n => n.type === 'inputNode');
                        if (startNode && task.inputs) {
                            startNode.data = {
                                ...startNode.data,
                                prompt: String(task.inputs.data ?? task.inputs.prompt ?? (startNode.data as InputNodeData).prompt ?? '')
                            } as InputNodeData;
                        }
                        const subEngine = new WorkflowEngine(
                            subgraphData.subgraph.nodes,
                            subgraphData.subgraph.edges,
                            () => {}
                        );
                        const subResults = await subEngine.run({
                            bypassCache: options?.bypassCache,
                            callbacks: options?.callbacks
                        });
                        const subOutputNode = subgraphData.subgraph.nodes.find(n => n.type === 'outputNode');
                        output = subOutputNode ? subResults.get(subOutputNode.id) : Array.from(subResults.values()).pop();
                    } else {
                        output = task.inputs.data ?? task.inputs.prompt;
                    }
                    break;
                }
            }

            if (canCache && cacheKey) {
                this.executionCache.set(cacheKey, output);
            }

            this.results.set(node.id, output);
            this.updateNodeStatus(node.id, Status.DONE, output);
            options?.callbacks?.onNodeComplete?.(node.id, output, false);

            this.enqueueDownstream(node.id, output, routerHandle);
        } catch (err: unknown) {
            logger.error(`[WorkflowEngine] Node ${node.id} failed:`, err);
            const msg = err instanceof Error ? err.message : 'Unknown error';
            this.updateNodeStatus(node.id, Status.ERROR, msg);
            options?.callbacks?.onNodeError?.(node.id, msg);

            // Prevent any downstream outputNode from retaining DONE status from an earlier sibling branch
            const failedNodeLabel = 'departmentName' in node.data ? node.data.departmentName : node.id;
            const downstreamOutputs = this.edges
                .filter(e => e.source === node.id)
                .map(e => this.nodes.find(n => n.id === e.target))
                .filter((dst): dst is CustomNode => Boolean(dst && dst.type === 'outputNode' && dst.data?.status === Status.DONE));
            for (const outNode of downstreamOutputs) {
                const outErr = `Upstream branch failed (${failedNodeLabel}); workflow output incomplete.`;
                this.results.delete(outNode.id);
                this.updateNodeStatus(outNode.id, Status.ERROR, outErr);
                options?.callbacks?.onNodeError?.(outNode.id, outErr);
            }
        }
    }

    private enqueueDownstream(nodeId: string, output: unknown, routerHandle?: string) {
        const outgoing = this.edges.filter(e => e.source === nodeId);
        for (const edge of outgoing) {
            // If this node produced a handle (Router/Gatekeeper), only follow matching edges
            if (routerHandle && edge.sourceHandle && edge.sourceHandle !== routerHandle) {
                continue;
            }
            const target = this.nodes.find(n => n.id === edge.target);
            if (target) {
                this.executionQueue.push({
                    nodeId: target.id,
                    inputs: { data: output, ...(edge.targetHandle ? { [edge.targetHandle]: output } : {}) },
                });
            }
        }
    }

    // -----------------------------------------------------------------------
    // Logic node handlers
    // -----------------------------------------------------------------------

    private async executeLogicNode(
        node: CustomNode,
        inputs: Record<string, unknown>
    ): Promise<{ output: unknown; handle?: string }> {
        const data = node.data as LogicNodeData;

        switch (data.jobId) {

            // ── Router (Switch) ─────────────────────────────────────────────
            case 'router': {
                const condition = data.config?.condition ?? '';
                let result = false;

                if (condition) {
                    try {
                        const dataStr = typeof inputs.data === 'string' ? inputs.data : JSON.stringify(inputs.data);

                        if (condition === 'true') {
                            result = true;
                        } else if (condition === 'false') {
                            result = false;
                        } else {
                            // Safe expression evaluation for $data
                            let evaluated = false;
                            let matched = false;

                            // Handle $data.includes("...")
                            const includeMatch = condition.match(/^\$data\.includes\((['"])(.*?)\1\)$/);
                            if (includeMatch && includeMatch[2]) {
                                evaluated = dataStr.includes(includeMatch[2]);
                                matched = true;
                            }

                            // Handle basic comparisons: $data === "value", $data > 5
                            if (!matched) {
                                const cmpMatch = condition.match(/^\$data\s*(===|!==|==|!=|>|<|>=|<=)\s*(.+)$/);
                                if (cmpMatch && cmpMatch[1] && cmpMatch[2]) {
                                    const op = cmpMatch[1];
                                    let right = cmpMatch[2].trim();

                                    // Remove quotes if present
                                    if (/^['"].*['"]$/.test(right)) {
                                        right = right.slice(1, -1);
                                    }

                                    const dataNum = Number(dataStr);
                                    const rightNum = Number(right);
                                    const isNumeric = !isNaN(dataNum) && !isNaN(rightNum);

                                    switch (op) {
                                        case '===': evaluated = dataStr === right; break;
                                        case '!==': evaluated = dataStr !== right; break;
                                        case '==': evaluated = dataStr == right; break;
                                        case '!=': evaluated = dataStr != right; break;
                                        case '>': evaluated = isNumeric ? dataNum > rightNum : dataStr > right; break;
                                        case '<': evaluated = isNumeric ? dataNum < rightNum : dataStr < right; break;
                                        case '>=': evaluated = isNumeric ? dataNum >= rightNum : dataStr >= right; break;
                                        case '<=': evaluated = isNumeric ? dataNum <= rightNum : dataStr <= right; break;
                                    }
                                    matched = true;
                                }
                            }

                            // TypeSafe AI (JEV System One) semantic judgment fallback for natural language router conditions
                            if (!matched) {
                                try {
                                    const { judgeWorkflowCondition } = await import('@/config/typesafeJudgments');
                                    const typesafeVerdict = await judgeWorkflowCondition(dataStr, condition);
                                    if (typesafeVerdict !== null) {
                                        evaluated = typesafeVerdict;
                                        matched = true;
                                    }
                                } catch (_tsErr) {
                                    // Fallback to truthiness check
                                }
                            }

                            result = matched ? evaluated : Boolean(inputs.data);
                        }
                    } catch (err) {
                        logger.warn(`[WorkflowEngine] Router condition evaluation failed:`, err);
                        result = Boolean(inputs.data);
                    }
                } else {
                    result = Boolean(inputs.data);
                }

                return { output: inputs.data, handle: result ? 'true' : 'false' };
            }

            // ── Gatekeeper (Human-in-the-loop) ──────────────────────────────
            case 'gatekeeper': {
                this.updateNodeStatus(node.id, Status.WAITING_FOR_APPROVAL, inputs.data);

                const approved = await new Promise<boolean>((resolve) => {
                    this.approvalCallbacks.set(node.id, resolve);
                    // 5-minute timeout — auto-reject if nobody responds
                    setTimeout(() => {
                        if (this.approvalCallbacks.has(node.id)) {
                            this.approvalCallbacks.delete(node.id);
                            resolve(false);
                        }
                    }, 5 * 60 * 1000);
                });

                return { output: inputs.data, handle: approved ? 'approve' : 'reject' };
            }

            // ── Variables: Set ───────────────────────────────────────────────
            case 'set_variable': {
                const key = data.config?.variableKey ?? node.id;
                this.blackboard.set(key, inputs.data ?? inputs.value);
                return { output: inputs.data ?? inputs.value };
            }

            // ── Variables: Get ───────────────────────────────────────────────
            case 'get_variable': {
                const key = data.config?.variableKey ?? node.id;
                return { output: this.blackboard.get(key) ?? null };
            }

            default:
                return { output: inputs.data };
        }
    }

    // -----------------------------------------------------------------------
    // Node status helper
    // -----------------------------------------------------------------------

    private updateNodeStatus(nodeId: string, status: Status, result?: unknown) {
        this.setNodes((currentNodes) => {
            const updated = currentNodes.map(n =>
                n.id === nodeId
                    ? { ...n, data: { ...n.data, status, result: (result !== undefined ? result : (n.data as unknown as Record<string, unknown>).result) } as typeof n.data }
                    : n
            );
            this.nodes = updated;
            return updated;
        });
    }
}
