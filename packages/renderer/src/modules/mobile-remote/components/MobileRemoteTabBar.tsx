import { type LucideIcon, Layers, Mic, Music2, Navigation, Settings, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';

export type TabId = 'capture' | 'studio' | 'encounters' | 'road' | 'settings' | 'home' | 'boardroom' | 'stream';

interface Tab {
  id: TabId;
  icon: LucideIcon;
  label: string;
}

const TABS: Tab[] = [
  { id: 'home', icon: Mic, label: 'Capture' },
  { id: 'studio', icon: Sparkles, label: 'Studio' },
  { id: 'stream', icon: Music2, label: 'Vault' },
  { id: 'encounters', icon: Layers, label: 'Feed' },
  { id: 'road', icon: Navigation, label: 'Road' },
  { id: 'settings', icon: Settings, label: 'More' },
];

interface MobileRemoteTabBarProps {
  activeTab: TabId;
  /** Paired with a desktop studio: every room is usable, not only the field-ready ones. */
  isPaired: boolean;
  onSelect: (tabId: TabId) => void;
}

/** The Mobile Remote's bottom room bar. */
export function MobileRemoteTabBar({ activeTab, isPaired, onSelect }: MobileRemoteTabBarProps) {
  return (
  <nav
    aria-label="Mobile Remote rooms"
    className="fixed bottom-0 inset-x-0 z-40 px-3 pointer-events-none pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))]"
  >
    <div className="max-w-md mx-auto h-[60px] bg-[#14100c]/90 backdrop-blur-3xl border border-white/10 rounded-[24px] shadow-[0_20px_50px_rgba(0,0,0,0.6)] flex items-center justify-around px-1 pointer-events-auto relative overflow-hidden">
      {/* Subtle Inner Warm Glow */}
      <div className="absolute inset-0 bg-linear-to-b from-white/[0.03] to-transparent pointer-events-none" />
      
      {TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        // Field-independent tabs (Encounters, Capture, Settings, Studio) can function standalone in the field
        const isFieldReadyTab = tab.id === 'encounters' || tab.id === 'capture' || tab.id === 'settings' || tab.id === 'studio' || tab.id === 'stream' || isPaired;
        return (
            <button
            key={tab.id}
            onClick={() => {
              if (isFieldReadyTab) onSelect(tab.id);
            }}
            disabled={!isFieldReadyTab}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              "relative flex flex-col items-center justify-center flex-1 h-full gap-0.5 transition-all duration-300 cursor-pointer",
              !isFieldReadyTab ? "opacity-20 grayscale cursor-not-allowed" : "active:scale-90",
              isActive ? "text-white" : "text-stone-500 hover:text-stone-300"
            )}
            style={{ minHeight: '48px' }}
          >
            <AnimatePresence>
              {isActive && (
                <motion.div
                  layoutId="active-tab-bg"
                  className="absolute inset-1 rounded-2xl bg-white/[0.06] border border-white/5"
                  initial={false}
                  transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
                />
              )}
            </AnimatePresence>

            <div className={cn(
              "relative z-10 transition-transform duration-300",
              isActive && "-translate-y-0.5 scale-105"
            )}>
              <tab.icon className={cn(
                "w-5 h-5",
                isActive ? "text-[#00ff66] drop-shadow-[0_0_10px_rgba(0,255,102,0.5)]" : "text-inherit"
              )} />
            </div>
            
            <span className={cn(
              "relative z-10 text-[8.5px] font-bold uppercase tracking-wider transition-all duration-300 font-display",
              isActive ? "opacity-100 scale-100 text-stone-100" : "opacity-60 scale-90 text-stone-500"
            )}>
              {tab.label}
            </span>

            {isActive && (
              <motion.div 
                layoutId="active-pill"
                className="absolute bottom-1 w-1 h-1 bg-[#00ff66] rounded-full shadow-[0_0_8px_rgba(0,255,102,0.9)]"
              />
            )}
          </button>
        );
      })}
    </div>
  </nav>
  );
}
