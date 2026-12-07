"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import { KibbleIcon, WaterDropIcon, ScaleIcon, ShieldIcon } from "./Icons";

const IOS_EASE = [0.16, 1, 0.3, 1] as const;

interface HelpCard {
  number: string;
  title: string;
  shortDesc: string;
  fullDesc: string;
  icon: typeof KibbleIcon;
  badge: string;
  badgeLabel: string;
  render3D: React.ReactNode;
}

const CARDS: HelpCard[] = [
  {
    number: "/ 01",
    title: "Monitor intake across daily cycles",
    shortDesc: "Sub-gram intake measurement and meal frequency detection.",
    fullDesc:
      "Scan your cat's exact feeding frequency and consumption habits in real-time. Detect irregularities such as skipped meals, sudden overeating, or rapid weight fluctuations using 24-bit continuous load-cell metrics.",
    icon: KibbleIcon,
    badge: "35g",
    badgeLabel: "Typical meal, weighed live",
    render3D: (
      <div className="relative w-28 h-28 flex items-center justify-center">
        {/* Minimalist 3D Chute & Kibble Visual */}
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#2A2A30] to-[#141416] border border-white/15 flex items-center justify-center shadow-2xl transform -rotate-6 group-hover:rotate-0 transition-transform duration-300">
          <KibbleIcon className="w-10 h-10 text-white" />
        </div>
        <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-white text-black flex items-center justify-center font-mono text-[10px] font-bold shadow-lg">
          35g
        </div>
      </div>
    ),
  },
  {
    number: "/ 02",
    title: "Effortless Portions & Whisper Flow",
    shortDesc: "Silent servo auto-detach and 600ms soft-stop pump.",
    fullDesc:
      "Eliminate mealtime anxiety and whisker fatigue. The SG90 servo cuts PWM hold-duty immediately to eliminate motor hum, while the 600ms cosine decay pump prevents water splashing and electric transients.",
    icon: WaterDropIcon,
    badge: "0dB",
    badgeLabel: "Servo hum after dispense",
    render3D: (
      <div className="relative w-28 h-28 flex items-center justify-center">
        {/* Minimalist 3D Fluidics Visual */}
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#2A2A30] to-[#141416] border border-white/15 flex items-center justify-center shadow-2xl transform rotate-3 group-hover:rotate-0 transition-transform duration-300">
          <WaterDropIcon className="w-10 h-10 text-white" />
        </div>
        <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-white text-black flex items-center justify-center font-mono text-[10px] font-bold shadow-lg">
          0dB
        </div>
      </div>
    ),
  },
  {
    number: "/ 03",
    title: "Continuous Biometric Health Tracking",
    shortDesc: "Hospital-grade weight tracking without intrusive wearables.",
    fullDesc:
      "Track baseline feline wellness non-invasively. The 10kg load cell measures entry mass and meal grams with ±0.1g resolution, streaming encrypted telemetry to your private cloud dashboard.",
    icon: ShieldIcon,
    badge: "24b",
    badgeLabel: "Load-cell ADC resolution",
    render3D: (
      <div className="relative w-28 h-28 flex items-center justify-center">
        {/* Minimalist 3D Biometric Scale Visual */}
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-[#2A2A30] to-[#141416] border border-white/15 flex items-center justify-center shadow-2xl transform -rotate-3 group-hover:rotate-0 transition-transform duration-300">
          <ScaleIcon className="w-10 h-10 text-white" />
        </div>
        <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-white text-black flex items-center justify-center font-mono text-[10px] font-bold shadow-lg">
          24b
        </div>
      </div>
    ),
  },
];

export default function HowPawStationHelps() {
  const [flipped, setFlipped] = useState<Record<number, boolean>>({});

  const toggleCard = (idx: number) => {
    setFlipped((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <section id="features" className="py-24 sm:py-32 px-6 sm:px-10 lg:px-14 bg-[#111113] text-white border-t border-white/[0.08]">
      <div className="max-w-7xl mx-auto">
        {/* Section Header with iOS Curve Reveal */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.05 }}
          transition={{ duration: 0.6, ease: IOS_EASE }}
          className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start mb-14 sm:mb-20"
        >
          <div className="lg:col-span-5">
            <h2 className="text-[clamp(2.4rem,5vw,3.8rem)] font-extrabold tracking-[-0.03em] text-white leading-[1.08]">
              How Can
              <br />
              PawStation Help?
            </h2>
          </div>

          <div className="lg:col-span-7 flex flex-col items-start lg:pl-6">
            <p className="text-[14.5px] sm:text-[16px] text-[#9CA3AF] leading-relaxed mb-4 max-w-xl">
              With strong foundations in feline nutrition and open hardware, our automated workstation solves common challenges cat owners face—preventing obesity, reducing mealtime stress, and detecting health issues days in advance.
            </p>
            <a
              href="#faq"
              className="group inline-flex items-center gap-2 text-[13px] font-semibold text-white hover:opacity-75 transition-opacity touch-manipulation"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-white" />
              <span>FAQ</span>
              <span className="transition-transform duration-200 group-hover:translate-x-1">→</span>
            </a>
          </div>
        </motion.div>

        {/* 3 Numbered Feature Cards — tap / click / Enter flips to reveal details */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {CARDS.map((card, idx) => {
            const isFlipped = !!flipped[idx];
            return (
              <motion.div
                key={card.number}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.05 }}
                transition={{ duration: 0.5, delay: idx * 0.08, ease: IOS_EASE }}
                className="[perspective:1400px]"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-pressed={isFlipped}
                  aria-label={`${card.title}. ${isFlipped ? "Showing details, activate to flip back" : "Activate to flip and see details"}`}
                  onClick={() => toggleCard(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      toggleCard(idx);
                    }
                  }}
                  style={{ transform: isFlipped ? "rotateY(180deg)" : "rotateY(0deg)" }}
                  className="group relative grid h-full cursor-pointer select-none touch-manipulation rounded-2xl outline-none [transform-style:preserve-3d] transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:duration-0 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#111113]"
                >
                  {/* FRONT — both faces share one grid cell, so the card is as tall as the taller face at any width */}
                  <div
                    aria-hidden={isFlipped}
                    className="[grid-area:1/1] [backface-visibility:hidden] [-webkit-backface-visibility:hidden] p-6 sm:p-8 rounded-2xl flex flex-col justify-between min-h-[380px] sm:min-h-[420px] overflow-hidden border bg-[#161619] border-white/10 group-hover:border-white/25 group-hover:bg-[#19191D] shadow-lg transition-colors duration-200"
                  >
                    <div className="flex items-center justify-between text-[12px] font-mono">
                      <span className="text-[#6B7280] group-hover:text-neutral-300 transition-colors">{card.number}</span>
                      <span className="inline-flex items-center gap-1.5 text-[#6B7280] group-hover:text-neutral-300 transition-colors">
                        <FlipGlyph />
                        <span>Flip</span>
                      </span>
                    </div>

                    <div className="flex-1 my-auto py-5 sm:py-8 flex items-center justify-center pointer-events-none">
                      <div className={idx % 2 === 0 ? "animate-float" : "animate-float-delayed"}>
                        {card.render3D}
                      </div>
                    </div>

                    <div className="relative z-10 pt-2">
                      <h3 className="text-[19px] sm:text-[22px] font-bold text-white tracking-tight leading-snug mb-2.5 min-h-[48px] sm:min-h-[54px] flex items-end">
                        {card.title}
                      </h3>
                      <p className="text-[13px] sm:text-[14px] leading-relaxed text-[#9CA3AF]">{card.shortDesc}</p>
                    </div>
                  </div>

                  {/* BACK */}
                  <div
                    aria-hidden={!isFlipped}
                    style={{ transform: "rotateY(180deg)" }}
                    className="[grid-area:1/1] [backface-visibility:hidden] [-webkit-backface-visibility:hidden] p-6 sm:p-8 rounded-2xl flex flex-col min-h-[380px] sm:min-h-[420px] overflow-hidden border bg-[#1C1C22] border-white/35 shadow-[0_12px_36px_rgba(0,0,0,0.45)] ring-1 ring-white/10"
                  >
                    <div className="flex items-center justify-between text-[12px] font-mono">
                      <span className="text-white font-bold">{card.number}</span>
                      <span className="inline-flex items-center gap-1.5 text-neutral-300">
                        <FlipGlyph />
                        <span>Back</span>
                      </span>
                    </div>

                    <h3 className="mt-6 sm:mt-8 text-[19px] sm:text-[22px] font-bold text-white tracking-tight leading-snug">
                      {card.title}
                    </h3>

                    <p className="mt-3 text-[13.5px] sm:text-[15px] leading-relaxed text-[#C4C7CE]">{card.fullDesc}</p>

                    <div className="mt-auto pt-6 flex items-center gap-3 border-t border-white/10">
                      <span className="shrink-0 w-11 h-11 rounded-full bg-white text-black flex items-center justify-center font-mono text-[12px] font-bold">
                        {card.badge}
                      </span>
                      <span className="text-[12px] sm:text-[13px] text-[#9CA3AF] leading-snug">{card.badgeLabel}</span>
                    </div>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function FlipGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 8a5.5 5.5 0 0 1 9.6-3.7" />
      <path d="M12.5 2v2.8H9.7" />
      <path d="M13.5 8a5.5 5.5 0 0 1-9.6 3.7" />
      <path d="M3.5 14v-2.8h2.8" />
    </svg>
  );
}
