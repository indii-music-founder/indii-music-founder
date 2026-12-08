import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { pathToFileURL } from 'node:url';
import { accessControlService } from '../../security/AccessControlService';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import path from 'path';
import log from 'electron-log';
import { app } from 'electron';
import { existsSync } from 'fs';
import ffmpegPath from 'ffmpeg-static';
import type { RequestOptions } from '@modelcontextprotocol/sdk/shared/protocol.js';

export class MCPClientService {
    private blenderPairingToken = '';
    private pairingInProgress = false;
    private activeLocalCalls = 0;

    public async pairBlender(token: string): Promise<void> {
        if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Enter the current Blender session pairing code.');
        if (this.pairingInProgress || this.activeLocalCalls > 0) throw new Error('Wait for active local operations before pairing Blender.');
        this.pairingInProgress = true;
        try {
            if (this.localConnection) await this.localConnection;
            await this.localTransport?.close();
            this.localTransport = null;
            this.localClient = null;
            this.blenderPairingToken = token;
            if (!await this.connectLocal()) throw new Error('The local Blender connection is unavailable.');
        } catch (error) {
            this.blenderPairingToken = '';
            throw error;
        } finally {
            this.pairingInProgress = false;
        }
    }

    private localConnection: Promise<boolean> | null = null;
    private harnessConnection: Promise<boolean> | null = null;
    private localClient: Client | null = null;
    private localTransport: StdioClientTransport | null = null;

    private remoteClient: Client | null = null;
    private remoteTransport: SSEClientTransport | null = null;

    private harnessClient: Client | null = null;
    private harnessTransport: StdioClientTransport | null = null;

    private resolveBundledServerPath(packageName: 'mcp-server-local' | 'mcp-server-harness'): string | null {
        const overrideEnvName = packageName === 'mcp-server-local'
            ? 'INDII_LOCAL_MCP_SERVER_PATH'
            : 'INDII_HARNESS_MCP_SERVER_PATH';
        const overridePath = process.env[overrideEnvName];
        if (overridePath) {
            return existsSync(overridePath) ? overridePath : null;
        }

        const serverRelativePath = path.join(packageName, 'dist', 'index.js');

        if (app.isPackaged) {
            const packagedPath = path.join(process.resourcesPath, serverRelativePath);
            return existsSync(packagedPath) ? packagedPath : null;
        }

        const appPath = app.getAppPath();
        const candidates = [
            path.resolve(appPath, 'packages', packageName, 'dist', 'index.js'),
            path.resolve(appPath, '..', '..', 'packages', packageName, 'dist', 'index.js'),
            path.resolve(process.cwd(), 'packages', packageName, 'dist', 'index.js'),
        ];

        return candidates.find(candidate => existsSync(candidate)) ?? null;
    }

    /**
     * Initializes the connection to the local MCP server running over stdio
     */
    public async connectLocal(): Promise<boolean> {
        if (this.localConnection) return this.localConnection;
        if (this.localClient) return true;
        this.localConnection = this.initializeLocal();
        try { return await this.localConnection; }
        catch (error) {
            await this.localTransport?.close().catch(() => { /* Failed transport is already closed. */ });
            this.localClient = null;
            this.localTransport = null;
            throw error;
        } finally { this.localConnection = null; }
    }

    private async initializeLocal(): Promise<boolean> {
        const serverPath = this.resolveBundledServerPath('mcp-server-local');
        if (!serverPath) {
            log.warn('[MCP] Local MCP server is not built; skipping local MCP connection. Run `npm run build -w packages/mcp-server-local`.');
            return false;
        }

        const bundledFfmpeg = ffmpegPath ? ffmpegPath.replace('app.asar', 'app.asar.unpacked') : '';
        this.localTransport = new StdioClientTransport({
            command: process.execPath,
            args: [serverPath],
            env: {
                ...process.env,
                ...(bundledFfmpeg && existsSync(bundledFfmpeg) ? { INDII_FFMPEG_PATH: bundledFfmpeg } : {}),
                INDII_BLENDER_PAIRING_TOKEN: this.blenderPairingToken,
                ELECTRON_RUN_AS_NODE: '1',
            } as Record<string, string>,
        });

        const resetLocal = () => {
            log.warn('[MCP] Local MCP transport closed or errored; resetting client.');
            this.localClient = null;
            this.localTransport = null;
        };
        this.localTransport.onclose = resetLocal;
        this.localTransport.onerror = (err) => {
            log.error('[MCP] Local MCP transport error:', err);
            resetLocal();
        };

        this.localClient = new Client(
            {
                name: 'indii-main-mcp-client-local',
                version: '0.1.0',
            },
            {
                capabilities: { roots: {} },
            }
        );

        this.localClient.setRequestHandler(ListRootsRequestSchema, async () => ({
            roots: accessControlService.getApprovedPaths().map(root => ({ uri: pathToFileURL(root).href })),
        }));
        await this.localClient.connect(this.localTransport);
        log.info('[MCP] ✅ Connected to local MCP Server over Stdio');

        // Automatically connect harness MCP server
        await this.connectHarness().catch(err => {
            log.error('[MCP] ❌ Failed to automatically connect harness MCP:', err);
        });

        return true;
    }

    /**
     * Initializes the connection to the harness MCP server running over stdio
     */
    public async connectHarness(): Promise<boolean> {
        if (this.harnessConnection) return this.harnessConnection;
        if (this.harnessClient) return true;
        this.harnessConnection = this.initializeHarness();
        try { return await this.harnessConnection; }
        catch (error) {
            await this.harnessTransport?.close().catch(() => { /* Failed transport is already closed. */ });
            this.harnessClient = null;
            this.harnessTransport = null;
            throw error;
        } finally { this.harnessConnection = null; }
    }

    private async initializeHarness(): Promise<boolean> {
        const serverPath = this.resolveBundledServerPath('mcp-server-harness');
        if (!serverPath) {
            log.warn('[MCP] Harness MCP server is not built; skipping harness MCP connection. Run `npm run build -w packages/mcp-server-harness`.');
            return false;
        }

        this.harnessTransport = new StdioClientTransport({
            command: process.execPath,
            args: [serverPath],
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } as Record<string, string>,
        });

        const resetHarness = () => {
            log.warn('[MCP] Harness MCP transport closed or errored; resetting client.');
            this.harnessClient = null;
            this.harnessTransport = null;
        };
        this.harnessTransport.onclose = resetHarness;
        this.harnessTransport.onerror = (err) => {
            log.error('[MCP] Harness MCP transport error:', err);
            resetHarness();
        };

        this.harnessClient = new Client(
            {
                name: 'indii-main-mcp-client-harness',
                version: '0.1.0',
            },
            {
                capabilities: {},
            }
        );

        try {
            await this.harnessClient.connect(this.harnessTransport);
            log.info('[MCP] ✅ Connected to harness MCP Server over Stdio');
            return true;
        } catch (err) {
            this.harnessClient = null;
            this.harnessTransport = null;
            throw err;
        }
    }

    /**
     * Initializes the connection to the remote MCP server running over SSE
     */
    public async connectRemote(url: string): Promise<void> {
        if (this.remoteClient) {
            return;
        }

        this.remoteTransport = new SSEClientTransport(new URL(url));

        this.remoteClient = new Client(
            {
                name: 'indii-main-mcp-client-remote',
                version: '0.1.0',
            },
            {
                capabilities: {},
            }
        );

        await this.remoteClient.connect(this.remoteTransport);
        log.info(`[MCP] ✅ Connected to remote MCP Server over SSE at ${url}`);
    }

    /**
     * Disconnects all MCP connections
     */
    public async disconnect(): Promise<void> {
        this.blenderPairingToken = '';
        if (this.localTransport) {
            try {
                await this.localTransport.close();
            } catch (e) {
                log.warn('[MCP] Local transport close error:', e);
            }
            this.localTransport = null;
        }
        this.localClient = null;
        log.info('[MCP] 🛑 Disconnected from local MCP Server');

        if (this.harnessTransport) {
            try {
                await this.harnessTransport.close();
            } catch (e) {
                log.warn('[MCP] Harness transport close error:', e);
            }
            this.harnessTransport = null;
        }
        this.harnessClient = null;
        log.info('[MCP] 🛑 Disconnected from harness MCP Server');

        if (this.remoteTransport) {
            try {
                await this.remoteTransport.close();
            } catch (e) {
                log.warn('[MCP] Remote transport close error:', e);
            }
            this.remoteTransport = null;
        }
        this.remoteClient = null;
        log.info('[MCP] 🛑 Disconnected from remote MCP Server');
    }

    /**
     * Executes a tool provided by the MCP server
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public async executeTool(toolName: string, args: Record<string, unknown>, options?: RequestOptions): Promise<any> {
        const remoteTools = ['format_dsp_metadata'];
        const harnessTools = [
            'list_harness_catalog',
            'compile_harness',
            'get_harness_run',
            'list_harness_runs',
            'get_agent_harness_skill',
            'get_agent_harness_brief',
            'create_boardroom_decision',
            'explain_approval_gates'
        ];

        let targetClient = this.localClient;
        let clientType = 'local';

        if (remoteTools.includes(toolName)) {
            targetClient = this.remoteClient;
            clientType = 'remote';
        } else if (harnessTools.includes(toolName)) {
            targetClient = this.harnessClient;
            clientType = 'harness';
        }

        if (clientType === 'local') {
            if (this.localConnection) await this.localConnection;
            targetClient = this.localClient;
        } else if (clientType === 'harness') {
            if (this.localConnection) await this.localConnection;
            if (this.harnessConnection) await this.harnessConnection;
            targetClient = this.harnessClient;
        }
        if (!targetClient) {
            throw new Error(`MCP Client (${clientType}) is not connected for tool: ${toolName}`);
        }

        if (clientType === 'local' && this.pairingInProgress) throw new Error('Blender pairing is in progress. Try again when pairing finishes.');
        if (clientType === 'local') this.activeLocalCalls++;
        try {
            const response = await targetClient.callTool({
                name: toolName,
                arguments: args,
            }, undefined, options);
            return response;
        } catch (error) {
            log.error(`[MCP] Tool Call Error (${toolName} via ${clientType}):`, error);
            throw error;
        } finally {
            if (clientType === 'local') this.activeLocalCalls--;
        }
    }
}

// Export singleton instance
export const mcpClientService = new MCPClientService();
