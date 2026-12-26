'use client';

import { useState } from 'react';
import { Lock, ShieldCheck, ChevronRight } from 'lucide-react';

interface PocketLockOverlayProps {
    open: boolean;
    durationFormatted: string;
    onUnlock: () => void;
}

/**
 * Full-screen dimmed black overlay to prevent accidental pocket taps while
 * keeping the iPhone screen awake during consultation recording.
 */
export function PocketLockOverlay({ open, durationFormatted, onUnlock }: PocketLockOverlayProps) {
    const [sliderValue, setSliderValue] = useState(0);

    if (!open) return null;

    const handleSliderChange = (value: number) => {
        setSliderValue(value);
        if (value >= 90) {
            setSliderValue(0);
            onUnlock();
        }
    };

    const handleSliderRelease = () => {
        if (sliderValue < 90) {
            setSliderValue(0);
        }
    };

    return (
        <div
            className="fixed inset-0 z-[100] bg-black text-white flex flex-col items-center justify-between p-8 select-none touch-none"
            role="dialog"
            aria-modal="true"
            aria-label="Pocket lock active"
        >
            {/* Top subtle status */}
            <div className="flex items-center gap-2 text-xs text-white/40 pt-6">
                <Lock className="h-3.5 w-3.5" />
                <span>Pocket Lock Active</span>
            </div>

            {/* Center dim recording indicator */}
            <div className="flex flex-col items-center gap-4 text-center">
                <div className="flex items-center gap-2.5">
                    <span className="h-3 w-3 rounded-full bg-rose-500 animate-pulse" />
                    <span className="font-mono text-5xl font-semibold tracking-tight text-white/75">
                        {durationFormatted}
                    </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-white/45">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-500/70" />
                    <span>Pocket Lock • Screen kept awake</span>
                </div>
            </div>

            {/* Bottom slide-to-unlock control */}
            <div className="w-full max-w-xs pb-8 space-y-2">
                <div className="relative h-14 rounded-full bg-white/10 border border-white/15 flex items-center overflow-hidden">
                    <div
                        className="absolute inset-y-0 left-0 bg-white/15 transition-none pointer-events-none"
                        style={{ width: `${sliderValue}%` }}
                    />
                    <span className="w-full text-center text-xs font-medium text-white/50 tracking-wide pointer-events-none pl-10">
                        Slide to unlock
                    </span>
                    <div
                        className="absolute left-1 top-1 h-12 w-12 rounded-full bg-white/90 text-black flex items-center justify-center shadow-md pointer-events-none"
                        style={{
                            transform: `translateX(${(sliderValue / 100) * 232}px)`,
                        }}
                    >
                        <ChevronRight className="h-5 w-5" />
                    </div>
                    <input
                        type="range"
                        min={0}
                        max={100}
                        value={sliderValue}
                        aria-label="Slide to unlock"
                        onChange={(e) => handleSliderChange(Number(e.target.value))}
                        onPointerUp={handleSliderRelease}
                        onTouchEnd={handleSliderRelease}
                        onMouseUp={handleSliderRelease}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                </div>
                <p className="text-center text-[10px] text-white/30">
                    Prevents accidental taps while recording
                </p>
            </div>
        </div>
    );
}
