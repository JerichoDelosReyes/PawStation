"use client";

import { useAuth } from "@/lib/auth-context";
import { CatIcon, CheckIcon } from "./Icons";

// Lists the account's cats inside the profile menu
export default function CatSwitcher({ onAddCat }: { onAddCat: () => void }) {
  const { user, cats, catProfile, selectCat } = useAuth();
  if (!user) return null;

  return (
    <div className="mb-3 space-y-1">
      <span className="block text-[10.5px] font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
        Your Cats
      </span>
      <div className="max-h-[132px] overflow-y-auto space-y-1">
        {cats.map((cat) => {
          const active = cat.id === catProfile?.id;
          return (
            <button
              key={cat.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectCat(cat.id)}
              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[12px] font-semibold text-left transition-colors cursor-pointer ${
                active
                  ? "bg-neutral-100 dark:bg-white/10"
                  : "hover:bg-neutral-100 dark:hover:bg-white/[0.06] text-neutral-600 dark:text-neutral-300"
              }`}
            >
              <CatIcon className="w-3.5 h-3.5 fill-current shrink-0" />
              <span className="flex-1 truncate">{cat.catName}</span>
              {active && <CheckIcon className="w-3.5 h-3.5 shrink-0" />}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onAddCat}
        className="w-full px-2.5 py-1.5 rounded-lg border border-dashed border-black/15 dark:border-white/20 text-[12px] font-semibold cursor-pointer hover:bg-neutral-100 dark:hover:bg-white/[0.06]"
      >
        + Add Cat
      </button>
    </div>
  );
}
