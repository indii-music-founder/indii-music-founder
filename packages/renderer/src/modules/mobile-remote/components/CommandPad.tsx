/**
 * CommandPad — Quick-action button grid for the phone remote.
 * Provides one-tap access to common studio actions: navigate modules,
 * trigger agent commands, start generations, and toggle chat.
 *
 * Three plain groups: quick actions, "Ask your team" (opens a page on the
 * computer and asks its agent), and "Open on your computer" (module jump).
 *
 * Every button is explicitly designed to meet or exceed the 44x44px safety grid.
 */

import { useState } from 'react';
import { remoteRelayService } from '@/services/agent/RemoteRelayService';
import { logger } from '@/utils/logger';
import {
  Palette, Video, Music, DollarSign, Calendar, TrendingUp, Bot, Users, Activity, Image as ImageIcon,
  CheckSquare, ThumbsUp, Sparkles, Mic, LucideIcon, Zap,
  Settings, FileText, Globe, BarChart3, Shield,
  MessageSquare, Package, Wand2, Play, Navigation, AudioLines
} from 'lucide-react';
import type { ModuleId } from '@/core/constants';
import { cn } from '@/lib/utils';
import { remoteUi } from '@/modules/mobile-remote/remoteUi';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { liveConversationService } from '@/services/intelligence/LiveConversationService';

interface CommandPadProps {
  onSendCommand: (command: { type: string; payload: unknown }) => void | Promise<string | null | void>;
  isPaired: boolean;
  activeDesktopModule?: string | null;
  onOpenChat?: (commandId?: string) => void;
  onNavigateRemoteTab?: (tab: 'home' | 'road' | 'stream' | 'encounters' | 'settings') => void;
}

interface QuickAction {
  id: string;
  icon: LucideIcon;
  label: string;
  action: () => void;
}

interface DashboardHubCard {
  id: string;
  icon: LucideIcon;
  label: string;
  description: string;
  moduleId: ModuleId;
  agentPrompt: string;
}

export default function CommandPad({
  onSendCommand,
  isPaired,
  activeDesktopModule,
  onOpenChat,
  onNavigateRemoteTab,
}: CommandPadProps) {
  const [statusFeedback, setStatusFeedback] = useState<{ kind: 'info' | 'error'; message: string } | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  const navigateTo = (moduleId: ModuleId, label?: string) => {
    triggerHaptic(40);
    const maybePromise = onSendCommand({ type: 'navigate', payload: { module: moduleId } });
    void Promise.resolve(maybePromise)
      .then((result) => {
        if (result === null) {
          setStatusFeedback({ kind: 'error', message: 'Studio did not accept the navigation command.' });
          return;
        }
        if (label) {
          setStatusFeedback({ kind: 'info', message: `Switched Desktop Studio to ${label}.` });
        }
      })
      .catch((err: unknown) => {
        logger.error(`[CommandPad] Navigation to "${moduleId}" failed:`, err);
        setStatusFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Unable to switch Desktop Studio module.',
        });
      });
  };

  const dispatchRelayPrompt = async (
    actionId: string,
    prompt: string,
    options?: {
      agentId?: string;
      metadata?: Record<string, unknown>;
      successMessage?: string;
      openChatOnDispatch?: boolean;
    }
  ) => {
    if (!isPaired || pendingActionId) return;
    setPendingActionId(actionId);
    setStatusFeedback(null);
    try {
      const commandId = await remoteRelayService.sendCommand(
        prompt,
        options?.agentId,
        options?.metadata ?? { conversationMode: 'boardroom', source: 'mobile-remote' },
        'studio'
      );
      if (!commandId) {
        throw new Error('Studio did not accept the command.');
      }
      if (options?.openChatOnDispatch !== false) {
        onOpenChat?.(commandId);
      }
      if (options?.successMessage) {
        setStatusFeedback({ kind: 'info', message: options.successMessage });
      }
    } catch (err) {
      logger.error(`[CommandPad] Action "${actionId}" failed:`, err);
      setStatusFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to reach Desktop Studio.',
      });
    } finally {
      setPendingActionId(null);
    }
  };

  // Dual action: navigate desktop to module + dispatch Boardroom/agent query + open Chat on phone
  const triggerHubAction = (card: DashboardHubCard) => {
    triggerHaptic([40, 60]);
    navigateTo(card.moduleId);
    void dispatchRelayPrompt(card.id, card.agentPrompt, {
      successMessage: `Sent "${card.label}" to Boardroom.`,
      openChatOnDispatch: true,
    });
  };

  const quickActions: QuickAction[] = [
    {
      id: 'two-way-live',
      icon: AudioLines,
      label: 'Talk live',
      action: () => {
        triggerHaptic(50);
        void liveConversationService.startSession({ source: 'mobile-remote' }).catch((err: unknown) => {
          logger.error('[CommandPad] Live conversation start failed:', err);
          setStatusFeedback({
            kind: 'error',
            message: err instanceof Error ? err.message : 'Unable to start Two-Way Live conversation.',
          });
        });
        onSendCommand({ type: 'agent_action', payload: { action: 'open_chat' } });
        onOpenChat?.();
      },
    },
    {
      id: 'generate-image',
      icon: Wand2,
      label: 'Make image',
      action: () => {
        navigateTo('creative');
        void dispatchRelayPrompt(
          'generate-image',
          '[GENERATE_IMAGE] Create a stunning visual — cinematic lighting, bold composition',
          {
            metadata: { aspectRatio: '1:1', type: 'generate_image', source: 'mobile-remote' },
            successMessage: 'Visual generation sent to Studio.',
            openChatOnDispatch: true,
          }
        );
      },
    },
    {
      id: 'show-me',
      icon: ImageIcon,
      label: 'Latest visual',
      action: () => {
        triggerHaptic(40);
        void dispatchRelayPrompt('show-me', '[SHOW]', {
          successMessage: 'Requested latest visual from Studio.',
          openChatOnDispatch: true,
        });
      },
    },
    {
      id: 'ask-indii',
      icon: Zap,
      label: 'Open chat',
      action: () => {
        triggerHaptic(40);
        onSendCommand({ type: 'agent_action', payload: { action: 'open_chat' } });
        onOpenChat?.();
      },
    },
    {
      id: 'voice-note',
      icon: Mic,
      label: 'Voice memo',
      action: () => {
        triggerHaptic(40);
        if (onNavigateRemoteTab) {
          onNavigateRemoteTab('home');
        } else {
          setStatusFeedback({ kind: 'info', message: 'Use the Capture tab to record a Live Moment.' });
        }
      },
    },
    {
      id: 'road-mode',
      icon: Navigation,
      label: 'Road',
      action: () => {
        navigateTo('road', 'Road Mode');
        onNavigateRemoteTab?.('road');
      },
    },
    {
      id: 'daw-play',
      icon: Play,
      label: 'Play / pause',
      action: () => {
        triggerHaptic(60);
        onSendCommand({ type: 'daw_control', payload: { action: 'toggle_playback' } });
        setStatusFeedback({ kind: 'info', message: 'Sent playback toggle to Desktop Studio.' });
      },
    },
    {
      id: 'quick-sparkle',
      icon: Sparkles,
      label: 'Brainstorm',
      action: () => {
        triggerHaptic(40);
        void dispatchRelayPrompt(
          'quick-sparkle',
          "Let's brainstorm. Give me 5 creative ideas for my next project based on my profile and recent work.",
          {
            successMessage: 'Started Boardroom brainstorm.',
            openChatOnDispatch: true,
          }
        );
      },
    },
  ];

  // The 10 Main Dashboard Hub Cards
  const dashboardHubCards: DashboardHubCard[] = [
    {
      id: 'streams_today',
      icon: Music,
      label: 'Streams Today',
      description: 'DSPs daily streams metrics',
      moduleId: 'analytics',
      agentPrompt: 'Analyze my stream data for today. Provide an overview of organic spikes and highlight where listeners are driving the most velocity.',
    },
    {
      id: 'revenue_aggregated',
      icon: DollarSign,
      label: 'Aggregated Revenue',
      description: 'Royalty & Sales rollups',
      moduleId: 'finance',
      agentPrompt: 'Generate a month-to-date financial summary showing aggregated royalty streams vs merchandise store earnings.',
    },
    {
      id: 'next_release',
      icon: Calendar,
      label: 'Next Release Plan',
      description: 'Single distribution progress',
      moduleId: 'distribution',
      agentPrompt: 'Auditing pre-release readiness checks: verify metadata upload, DSP delivery timeline, and release-week checklists.',
    },
    {
      id: 'top_track',
      icon: TrendingUp,
      label: 'Top Track Focus',
      description: 'Highest velocity releases',
      moduleId: 'marketing',
      agentPrompt: 'Draft an aggressive, target-audience marketing sprint focusing on maximizing playlist placements and TikTok engagement for our top-performing track.',
    },
    {
      id: 'agent_activity',
      icon: Bot,
      label: 'Agent Workspaces',
      description: 'Team jobs feed',
      moduleId: 'dashboard' as ModuleId,
      agentPrompt: 'Report the current status of the active agent swarm. What legal clearances, brand reviews, or marketing copy drafts are currently pending?',
    },
    {
      id: 'audience_growth',
      icon: Users,
      label: 'Audience Metrics',
      description: 'Superfans and new followers',
      moduleId: 'social',
      agentPrompt: 'Check recent audience demographics. Provide recommendations for moving standard listeners into the high-LTV superfan tier based on recent platform engagement.',
    },
    {
      id: 'active_campaigns',
      icon: Activity,
      label: 'Ad Campaigns',
      description: 'Conversion rates & budgets',
      moduleId: 'marketing',
      agentPrompt: 'Audit all active digital campaigns. Flag underperforming creatives and optimize ad spend allocations based on high conversion groups.',
    },
    {
      id: 'pending_tasks',
      icon: CheckSquare,
      label: 'Pending Clearances',
      description: 'Legal & distribution tasks',
      moduleId: 'legal',
      agentPrompt: 'Verify outstanding contract reviews or legal clearance roadblocks. Identify what tasks require my immediate remote approval signature.',
    },
    {
      id: 'social_engagement',
      icon: ThumbsUp,
      label: 'Social Sentiment',
      description: 'Interactive analytics overview',
      moduleId: 'social',
      agentPrompt: 'Review recent fan comment feeds and sentiment trends. Highlight major fan questions and suggest interactive prompt templates to reply.',
    },
    {
      id: 'brand_identity',
      icon: Palette,
      label: 'Brand Compliance',
      description: 'Assets style integrity audit',
      moduleId: 'creative',
      agentPrompt: 'Perform a Brand Identity guidelines audit on recently generated music video moodboards and promotional graphics files.',
    },
  ];

  const moduleButtons = [
    { id: 'creative', icon: Palette, label: 'Creative' },
    { id: 'video', icon: Video, label: 'Video' },
    { id: 'music', icon: Music, label: 'Audio' },
    { id: 'distribution', icon: Globe, label: 'Distro' },
    { id: 'finance', icon: BarChart3, label: 'Finance' },
    { id: 'legal', icon: Shield, label: 'Legal' },
    { id: 'marketing', icon: TrendingUp, label: 'Marketing' },
    { id: 'social', icon: MessageSquare, label: 'Social' },
    { id: 'files', icon: FileText, label: 'Files' },
    { id: 'merch', icon: Package, label: 'Merch' },
    { id: 'publishing', icon: Globe, label: 'Publish' },
    { id: 'settings', icon: Settings, label: 'Settings' },
  ];

  return (
    <div className="space-y-7 pb-4">
      {!isPaired && (
        <p className={cn(remoteUi.card, 'px-3 py-2.5 text-sm text-stone-300')}>
          These control indii on your computer. Open it there to use them.
        </p>
      )}
      {statusFeedback && (
        <div
          role={statusFeedback.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'px-3 py-2.5 rounded-xl border text-sm',
            statusFeedback.kind === 'error'
              ? 'bg-red-500/10 border-red-500/25 text-red-200'
              : 'bg-[#00C853]/10 border-[#00C853]/25 text-green-100'
          )}
        >
          {statusFeedback.message}
        </div>
      )}

      <section aria-labelledby="remote-quick-actions">
        <h3 id="remote-quick-actions" className={cn(remoteUi.sectionTitle, 'mb-3')}>Quick actions</h3>
        <div className="grid grid-cols-4 gap-2">
          {quickActions.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={!isPaired || pendingActionId === action.id}
              onClick={action.action}
              className={cn(remoteUi.tile, 'min-h-[76px] px-1 text-center')}
            >
              <action.icon className="size-5 text-stone-300" aria-hidden="true" />
              <span className="text-xs font-medium leading-tight">{action.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="remote-ask-team">
        <h3 id="remote-ask-team" className={cn(remoteUi.sectionTitle, 'mb-1')}>Ask your team</h3>
        <p className={cn(remoteUi.muted, 'mb-3')}>Opens the page on your computer and asks the right agent. The answer shows up in Chat.</p>
        <div className="grid grid-cols-2 gap-2">
          {dashboardHubCards.map((card) => (
            <button
              key={card.id}
              type="button"
              disabled={!isPaired || pendingActionId === card.id}
              onClick={() => triggerHubAction(card)}
              className={cn(
                remoteUi.card,
                'flex flex-col items-start gap-1 p-3 text-left min-h-[88px] hover:bg-[#241e18] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60'
              )}
            >
              <card.icon className="size-4 text-stone-400" aria-hidden="true" />
              <span className="text-sm font-medium text-stone-100">{card.label}</span>
              <span className="text-xs text-stone-400 leading-snug line-clamp-2">{card.description}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="remote-open-page">
        <h3 id="remote-open-page" className={cn(remoteUi.sectionTitle, 'mb-3')}>Open on your computer</h3>
        <div className="grid grid-cols-3 gap-2">
          {moduleButtons.map((mod) => {
            const isActiveModule = activeDesktopModule === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                disabled={!isPaired}
                aria-pressed={isActiveModule}
                onClick={() => navigateTo(mod.id as ModuleId, mod.label)}
                className={cn(remoteUi.tile, 'relative', isActiveModule && 'border-[#FFB800]/50')}
              >
                {isActiveModule && (
                  <span aria-label="Open on your computer now" className="absolute top-2 right-2 size-2 rounded-full bg-[#FFB800]" />
                )}
                <mod.icon className="size-5 text-stone-300" aria-hidden="true" />
                <span className="text-xs font-medium">{mod.label}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
