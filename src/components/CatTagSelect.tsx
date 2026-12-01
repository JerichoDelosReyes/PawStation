"use client";

import type { Cat } from "@/lib/auth-context";

interface CatTagSelectProps {
  cats: Cat[];
  value: string | null;
  onChange: (catId: string | null) => void;
  label: string;
  className?: string;
}

// Picks which cat a scale visit belongs to. The scale cannot tell cats apart.
export default function CatTagSelect({ cats, value, onChange, label, className = "" }: CatTagSelectProps) {
  // A deleted cat leaves its visits unassigned
  const current = cats.some((c) => c.id === value) ? (value as string) : "";

  return (
    <select
      aria-label={label}
      value={current}
      onChange={(e) => onChange(e.target.value || null)}
      className={`max-w-[120px] truncate rounded-full px-2 py-1 text-[11px] font-bold cursor-pointer bg-white/70 dark:bg-[#181D2A] text-neutral-900 dark:text-white border border-black/10 dark:border-white/15 ${className}`}
    >
      <option value="">Unassigned</option>
      {cats.map((c) => (
        <option key={c.id} value={c.id}>
          {c.catName}
        </option>
      ))}
    </select>
  );
}
