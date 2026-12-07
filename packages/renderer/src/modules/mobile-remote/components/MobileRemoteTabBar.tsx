import { type LucideIcon, Mic, Music2, Navigation, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

export type TabId = 'capture' | 'studio' | 'encounters' | 'road' | 'settings' | 'home' | 'boardroom' | 'stream';

interface Tab {
  id: TabId;
  icon: LucideIcon;
  label: string;
}

// Four sections. The feed lives under Capture and Settings is the header button,
// so neither needs a tab. Every tab works without a Studio online.
const TABS: Tab[] = [
  { id: 'home', icon: Mic, label: 'Capture' },
  { id: 'studio', icon: Sparkles, label: 'Studio' },
  { id: 'stream', icon: Music2, label: 'Vault' },
  { id: 'road', icon: Navigation, label: 'Road' },
];

interface MobileRemoteTabBarProps {
  /** The section the current screen belongs to (see ROOM_FOR_TAB in MobileRemote). */
  room: TabId;
  onSelect: (tabId: TabId) => void;
}

/** The Mobile Remote's bottom section bar. */
export function MobileRemoteTabBar({ room, onSelect }: MobileRemoteTabBarProps) {
  return (
    <nav
      aria-label="Remote sections"
      className="fixed bottom-0 inset-x-0 z-40 border-t border-white/[0.08] bg-[#14100C]/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="max-w-md mx-auto grid grid-cols-4">
        {TABS.map((tab) => {
          const isActive = room === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelect(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex flex-col items-center justify-center gap-1 h-16 text-[11px] font-medium transition-colors cursor-pointer',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FFB800]/60',
                isActive ? 'text-[#FFB800]' : 'text-stone-400 hover:text-stone-200'
              )}
            >
              <tab.icon className="size-6" strokeWidth={isActive ? 2.2 : 1.8} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
