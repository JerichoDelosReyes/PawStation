"use client";

import React, { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { useAuth } from "@/lib/auth-context";

const IOS_EASE = [0.16, 1, 0.3, 1] as const;

interface MaterialItem {
  id: string;
  name: string;
  subtitle: string;
  icon: React.ReactNode;
}

// Row 1: Electronics & Sensors
const ROW_ONE_MATERIALS: MaterialItem[] = [
  {
    id: "esp32",
    name: "ESP32",
    subtitle: "Espressif ESP32 DevKit",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <rect x="9" y="9" width="6" height="6" />
        <path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3" />
      </svg>
    ),
  },
  {
    id: "hx711",
    name: "HX711",
    subtitle: "24-bit Load Cell Amplifier",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M7 12h3l2-4 2 8 2-4h1" />
      </svg>
    ),
  },
  {
    id: "load-cell",
    name: "Load Cell",
    subtitle: "10 kg Aluminum Bar",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#94A3B8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="7" width="20" height="10" rx="2" />
        <circle cx="6" cy="12" r="1.5" fill="#94A3B8" />
        <circle cx="18" cy="12" r="1.5" fill="#94A3B8" />
        <path d="M10 10v4M14 10v4" />
      </svg>
    ),
  },
  {
    id: "xy-mos",
    name: "XY-MOS",
    subtitle: "Dual MOSFET Switch Module",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
      </svg>
    ),
  },
  {
    id: "moisture-sensor",
    name: "Moisture Sensor",
    subtitle: "LM393 Comparator Board",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#14B8A6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2.5c0 0-6 7.5-6 11.5a6 6 0 0 0 12 0c0-4-6-11.5-6-11.5z" />
        <path d="M10 13v4M14 13v4" />
      </svg>
    ),
  },
  {
    id: "capacitor",
    name: "Capacitor",
    subtitle: "470-1000 µF Electrolytic",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#818CF8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 12h7M15 12h7" />
        <path d="M9 5v14M15 5v14" />
        <path d="M5 8h2M6 7v2" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    id: "diode",
    name: "Diode",
    subtitle: "1N4007 Flyback Diode",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#F43F5E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 12h6M16 12h6" />
        <path d="M8 6l8 6-8 6V6z" fill="#F43F5E" fillOpacity="0.2" />
        <path d="M16 6v12" />
      </svg>
    ),
  },
];

// Row 2: Actuation, Power & Structure
const ROW_TWO_MATERIALS: MaterialItem[] = [
  {
    id: "water-pump",
    name: "Water Pump",
    subtitle: "3-5V Submersible Micro Pump",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#0EA5E9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="5" y="8" width="14" height="12" rx="3" />
        <path d="M12 3v5M9 3h6" />
        <circle cx="12" cy="14" r="2.5" />
      </svg>
    ),
  },
  {
    id: "servo-motor",
    name: "Servo Motor",
    subtitle: "SG90 Micro Servo",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#FB923C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="6" width="16" height="12" rx="2" />
        <circle cx="15" cy="12" r="3" />
        <path d="M2 9v6M22 9v6" />
      </svg>
    ),
  },
  {
    id: "5v-supply",
    name: "5V Supply",
    subtitle: "Phone Charger / Power Bank",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#84CC16" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="6" width="16" height="12" rx="2" />
        <path d="M19 10h2v4h-2" />
        <path d="M8 12h4M10 10v4" />
      </svg>
    ),
  },
  {
    id: "breadboard",
    name: "Breadboard",
    subtitle: "Solderless, 830-Point",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#CBD5E1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <circle cx="6" cy="8" r="0.8" fill="#CBD5E1" />
        <circle cx="10" cy="8" r="0.8" fill="#CBD5E1" />
        <circle cx="14" cy="8" r="0.8" fill="#CBD5E1" />
        <circle cx="18" cy="8" r="0.8" fill="#CBD5E1" />
        <circle cx="6" cy="16" r="0.8" fill="#CBD5E1" />
        <circle cx="10" cy="16" r="0.8" fill="#CBD5E1" />
        <circle cx="14" cy="16" r="0.8" fill="#CBD5E1" />
        <circle cx="18" cy="16" r="0.8" fill="#CBD5E1" />
        <line x1="2" y1="12" x2="22" y2="12" strokeDasharray="2 2" strokeWidth="1" />
      </svg>
    ),
  },
  {
    id: "jumper-wires",
    name: "Jumper Wires",
    subtitle: "Male and Female Dupont",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#EAB308" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 18c3-8 5-12 8-12s5 4 8 12" />
        <circle cx="4" cy="18" r="1.5" fill="#EAB308" />
        <circle cx="20" cy="18" r="1.5" fill="#EAB308" />
      </svg>
    ),
  },
  {
    id: "usb-cable",
    name: "USB Cable",
    subtitle: "Data-Capable USB Cable",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#A855F7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="19" r="2" />
        <path d="M12 17V7M9 7h6M9 3h6v4H9z" />
        <path d="M6 10l6-3 6 3" />
      </svg>
    ),
  },
  {
    id: "frame",
    name: "Frame",
    subtitle: "Cardboard, Bottles and Tubing",
    icon: (
      <svg className="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="#D97706" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12" />
      </svg>
    ),
  },
];

interface MaterialRowProps {
  items: MaterialItem[];
  direction: "left" | "right";
  speedSeconds?: number;
  ariaLabel: string;
}

function MaterialCard({ item }: { item: MaterialItem }) {
  return (
    <div className="relative w-[220px] sm:w-[260px] md:w-[280px] h-[120px] sm:h-[135px] md:h-[140px] rounded-[22px] sm:rounded-[24px] bg-[#18181B] border border-white/10 hover:border-white/30 hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 flex flex-col justify-center items-center px-5 sm:px-6 shadow-sm shrink-0 select-none">
      <div className="opacity-95 hover:opacity-100 transition-opacity flex items-center gap-2.5 sm:gap-3 pointer-events-none">
        {item.icon}
        <span className="text-[18px] sm:text-[20px] md:text-[22px] font-bold tracking-tight font-sans text-white">
          {item.name}
        </span>
      </div>
      <span className="text-[10.5px] sm:text-[11px] font-mono text-[#6B7280] mt-1.5 sm:mt-2 text-center pointer-events-none line-clamp-1">
        {item.subtitle}
      </span>
    </div>
  );
}

function MaterialMarqueeRow({
  items,
  direction,
  speedSeconds = 28,
  ariaLabel,
}: MaterialRowProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const hoveredRef = useRef(false);
  const touchingRef = useRef(false);

  // Drift by moving scrollLeft (not a CSS transform) so swipe and trackpad
  // scrolling work. The items are rendered twice, so jumping by half loops.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let frame = 0;
    let prevTime = performance.now();
    let idleUntil = 0;
    let pos = direction === "left" ? 1 : el.scrollWidth / 2;
    el.scrollLeft = pos;
    let written = el.scrollLeft;

    const tick = (time: number) => {
      const dt = Math.min(time - prevTime, 50) / 1000;
      prevTime = time;
      const half = el.scrollWidth / 2;

      // Moved by someone else (finger, trackpad, arrow): back off for a moment
      if (Math.abs(el.scrollLeft - written) > 1) {
        idleUntil = time + 1200;
        pos = el.scrollLeft;
        written = el.scrollLeft;
      }

      const paused =
        reduceMotion || hoveredRef.current || touchingRef.current || time < idleUntil;
      if (!paused) {
        pos += (direction === "left" ? 1 : -1) * (half / speedSeconds) * dt;
      }

      const wrapped = pos < 1 ? pos + half : pos > half + 1 ? pos - half : pos;
      if (!paused || wrapped !== pos) {
        pos = wrapped;
        el.scrollLeft = pos;
        written = el.scrollLeft;
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [direction, speedSeconds]);

  const handleArrowScroll = (arrowDir: "left" | "right") => {
    if (!containerRef.current) return;
    const delta = arrowDir === "left" ? -280 : 280;
    containerRef.current.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      className="group/row relative w-full"
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") hoveredRef.current = true;
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
      }}
    >
      {/* Subtle Desktop Left Arrow */}
      <button
        type="button"
        onClick={() => handleArrowScroll("left")}
        aria-label={`Scroll ${ariaLabel} left`}
        className="absolute left-3 sm:left-6 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#1A1A1E]/85 hover:bg-[#26262C] border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-md opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-all duration-200 hover:scale-105 active:scale-95 select-none hidden sm:flex touch-manipulation cursor-pointer"
      >
        <span className="text-lg leading-none font-semibold">‹</span>
      </button>

      {/* Hardware-Accelerated Marquee Track */}
      <div
        ref={containerRef}
        onTouchStart={() => {
          touchingRef.current = true;
        }}
        onTouchEnd={() => {
          touchingRef.current = false;
        }}
        onTouchCancel={() => {
          touchingRef.current = false;
        }}
        className="flex w-full overflow-x-auto overscroll-x-contain no-scrollbar select-none py-1 sm:py-2"
      >
        <div className="flex w-max gap-4 sm:gap-6 pr-4 sm:pr-6 shrink-0">
          {/* Render 2 continuous sets for a seamless infinite loop */}
          {items.map((item, idx) => (
            <MaterialCard key={`set1-${item.id}-${idx}`} item={item} />
          ))}
          {items.map((item, idx) => (
            <MaterialCard key={`set2-${item.id}-${idx}`} item={item} />
          ))}
        </div>
      </div>

      {/* Subtle Desktop Right Arrow */}
      <button
        type="button"
        onClick={() => handleArrowScroll("right")}
        aria-label={`Scroll ${ariaLabel} right`}
        className="absolute right-3 sm:right-6 top-1/2 -translate-y-1/2 z-20 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#1A1A1E]/85 hover:bg-[#26262C] border border-white/20 text-white flex items-center justify-center shadow-xl backdrop-blur-md opacity-0 group-hover/row:opacity-100 focus:opacity-100 transition-all duration-200 hover:scale-105 active:scale-95 select-none hidden sm:flex touch-manipulation cursor-pointer"
      >
        <span className="text-lg leading-none font-semibold">›</span>
      </button>
    </div>
  );
}

export default function EcosystemBand() {
  const { openAuthModal } = useAuth();

  return (
    <section
      id="ecosystem"
      className="relative pt-14 sm:pt-20 pb-16 sm:pb-28 px-4 sm:px-10 lg:px-16 bg-[#161618] text-white overflow-hidden"
    >
      <div id="materials" className="absolute -top-24" />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.05 }}
        transition={{ duration: 0.6, ease: IOS_EASE }}
        className="max-w-7xl mx-auto mb-8 sm:mb-10"
      >
        {/* Large "Our Materials" Title on Left */}
        <h2 className="text-[clamp(2.4rem,5.5vw,4.5rem)] font-extrabold tracking-[-0.035em] text-white leading-none mb-6">
          Our Materials
        </h2>

        {/* Full-Width Hairline Divider Beneath Headline */}
        <div className="w-full h-[1px] bg-white/15 mb-8 sm:mb-12" />

        {/* Right-Offset Column */}
        <div className="grid grid-cols-1 lg:grid-cols-12 mb-6 sm:mb-10">
          <div className="lg:col-span-4" />
          <div className="lg:col-span-8 max-w-xl">
            <p className="text-[13.5px] sm:text-[15px] leading-relaxed text-[#9CA3AF] mb-5 font-normal">
              PawStation is built from low-cost, easy-to-find parts. An ESP32 reads the scale and the water sensor, turns the feeder, runs the pump, and reports everything to this website over Wi-Fi. No special equipment needed, just a handful of modules and a bit of wiring.
            </p>

            <div>
              <button
                type="button"
                onClick={() => openAuthModal("signup")}
                className="group inline-flex items-center gap-2.5 text-[13.5px] sm:text-[14px] font-semibold text-white hover:opacity-85 transition-opacity touch-manipulation cursor-pointer active:scale-95"
              >
                <span className="w-5 h-5 rounded-full bg-white text-black flex items-center justify-center text-[10px] font-bold transition-transform duration-200 group-hover:scale-110">
                  ›
                </span>
                <span>Get Started</span>
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {/* ─────────────────────────────────────────────────────────────
          TWO-ROW INFINITE GPU-ACCELERATED MARQUEE
      ───────────────────────────────────────────────────────────── */}
      <div className="relative w-full overflow-hidden flex flex-col gap-3 sm:gap-4 py-1">
        {/* Soft edge fade masks for seamless entry/exit */}
        <div className="absolute top-0 bottom-0 left-0 w-12 sm:w-28 bg-gradient-to-r from-[#161618] to-transparent z-10 pointer-events-none" />
        <div className="absolute top-0 bottom-0 right-0 w-12 sm:w-28 bg-gradient-to-l from-[#161618] to-transparent z-10 pointer-events-none" />

        {/* Row 1: Sensors & Core Electronics (Smooth GPU Drift Left) */}
        <MaterialMarqueeRow
          items={ROW_ONE_MATERIALS}
          direction="left"
          speedSeconds={28}
          ariaLabel="Sensors and Core Electronics"
        />

        {/* Row 2: Actuation, Power & Structure (Smooth GPU Drift Right) */}
        <MaterialMarqueeRow
          items={ROW_TWO_MATERIALS}
          direction="right"
          speedSeconds={28}
          ariaLabel="Actuation, Power and Structure"
        />
      </div>
    </section>
  );
}
