"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { User, Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { dbSync } from "./database-sync";

export interface CatProfile {
  catName: string;
  catBreed: string;
  stationName: string;
}

export interface Cat extends CatProfile {
  id: string;
}

// Result of a cat change, so the UI can show why it was not saved
export type SaveResult = { ok: true } | { ok: false; error: string };

// Only the id of the cat being viewed is remembered in the browser
const SELECTED_CAT_KEY = "pawstation_selected_cat";
const CAT_COLUMNS = "id, cat_name, cat_breed, station_name";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  cats: Cat[];
  catProfile: Cat | null; // The cat currently being viewed
  selectCat: (catId: string) => void;
  addCat: (profile: CatProfile) => Promise<SaveResult>;
  updateCat: (catId: string, profile: CatProfile) => Promise<SaveResult>;
  deleteCat: (catId: string) => Promise<SaveResult>;
  isAuthModalOpen: boolean;
  authModalMode: "login" | "signup";
  openAuthModal: (mode?: "login" | "signup") => void;
  closeAuthModal: () => void;
  signOut: () => Promise<void>;
}

// Sanitize user inputs to prevent injection and limit length
function sanitizeString(input: string, maxLength = 60): string {
  if (!input) return "";
  return input
    .replace(/<[^>]*>/g, "") // strip HTML tags
    .replace(/[^\w\s\-'.]/gi, "") // allow standard alphanumeric and safe punctuation
    .trim()
    .slice(0, maxLength);
}

function cleanCatProfile(profile: CatProfile): CatProfile {
  return {
    catName: sanitizeString(profile.catName) || "Unnamed Cat",
    catBreed: sanitizeString(profile.catBreed || "Domestic Shorthair"),
    stationName: sanitizeString(profile.stationName || "PawStation Unit 1"),
  };
}

function toRow(profile: CatProfile) {
  return {
    cat_name: profile.catName,
    cat_breed: profile.catBreed,
    station_name: profile.stationName,
    updated_at: new Date().toISOString(),
  };
}

function fromRow(row: Record<string, string | null>): Cat {
  return {
    id: String(row.id),
    ...cleanCatProfile({
      catName: row.cat_name ?? "",
      catBreed: row.cat_breed ?? "",
      stationName: row.station_name ?? "",
    }),
  };
}

const notSaved: SaveResult = { ok: false, error: "Could not save. Check your connection and try again." };

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  loading: true,
  cats: [],
  catProfile: null,
  selectCat: () => {},
  addCat: async () => notSaved,
  updateCat: async () => notSaved,
  deleteCat: async () => notSaved,
  isAuthModalOpen: false,
  authModalMode: "login",
  openAuthModal: () => {},
  closeAuthModal: () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [cats, setCats] = useState<Cat[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const catProfile = cats.find((c) => c.id === selectedCatId) ?? cats[0] ?? null;
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"login" | "signup">("login");

  // Clean up any legacy localStorage profile cache on startup
  useEffect(() => {
    try {
      localStorage.removeItem("pawstation-cat-profile");
      setSelectedCatId(localStorage.getItem(SELECTED_CAT_KEY));
    } catch {
      /* ignore storage errors */
    }
  }, []);

  // Supabase auth listener and database synchronization
  useEffect(() => {
    async function syncProfileFromDatabase(currentUserId: string, fallbackMeta?: Record<string, unknown>) {
      try {
        // Automatically ensure user has a registered station in database
        dbSync.ensureUserStation(currentUserId, process.env.NEXT_PUBLIC_ESP32_HOST);

        const fetchCats = () =>
          supabase
            .from("cat_profiles")
            .select(CAT_COLUMNS)
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: true });

        let { data, error } = await fetchCats();
        // Never create or overwrite a cat when the lookup itself failed
        if (error || !data) return;

        // First sign-in: create the cat entered at sign-up
        if (data.length === 0 && typeof fallbackMeta?.cat_name === "string" && fallbackMeta.cat_name) {
          const firstCat = cleanCatProfile({
            catName: fallbackMeta.cat_name,
            catBreed: (fallbackMeta.cat_breed as string) || "",
            stationName: (fallbackMeta.station_name as string) || "",
          });
          // This can run twice at once. Using the user id as the first cat's id prevents duplicates.
          await supabase
            .from("cat_profiles")
            .upsert(
              { id: currentUserId, user_id: currentUserId, ...toRow(firstCat) },
              { onConflict: "id", ignoreDuplicates: true }
            );
          ({ data, error } = await fetchCats());
          if (error || !data) return;
        }

        setCats(data.map(fromRow));
      } catch {
        /* cat_profiles table lookup fallback */
      }
    }

    async function initAuth() {
      try {
        const { data } = await supabase.auth.getSession();
        setSession(data.session);
        setUser(data.session?.user ?? null);

        if (data.session?.user) {
          await syncProfileFromDatabase(
            data.session.user.id,
            data.session.user.user_metadata
          );
        }
      } catch {
        /* supabase auth init fail handled gracefully */
      } finally {
        setLoading(false);
      }
    }

    initAuth();

    const { data: authListener } = supabase.auth.onAuthStateChange(
      async (event, currentSession) => {
        setSession(currentSession);
        setUser(currentSession?.user ?? null);

        if (event === "SIGNED_OUT" || !currentSession?.user) {
          setUser(null);
          setSession(null);
          setCats([]);
          try {
            localStorage.removeItem("pawstation-cat-profile");
          } catch {
            /* ignore */
          }
        }

        if (currentSession?.user) {
          await syncProfileFromDatabase(
            currentSession.user.id,
            currentSession.user.user_metadata
          );
        }
      }
    );

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Support direct ?auth=login or ?auth=signup query parameters
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const params = new URLSearchParams(window.location.search);
        const authParam = params.get("auth");
        if (authParam === "signup" || authParam === "login") {
          setAuthModalMode(authParam);
          setIsAuthModalOpen(true);
        }
      } catch {
        /* ignore */
      }
    }
  }, []);

  const openAuthModal = (mode: "login" | "signup" = "login") => {
    setAuthModalMode(mode);
    setIsAuthModalOpen(true);
  };

  const closeAuthModal = () => {
    setIsAuthModalOpen(false);
  };

  const selectCat = (catId: string) => {
    setSelectedCatId(catId);
    try {
      localStorage.setItem(SELECTED_CAT_KEY, catId);
    } catch {
      /* ignore storage errors */
    }
  };

  // The station name describes the shared feeder, so keep it the same on every cat
  const shareStationName = async (userId: string, stationName: string) => {
    await supabase.from("cat_profiles").update({ station_name: stationName }).eq("user_id", userId);
    setCats((prev) => prev.map((c) => ({ ...c, stationName })));
  };

  const addCat = async (profile: CatProfile): Promise<SaveResult> => {
    if (!user) return notSaved;
    try {
      const { data, error } = await supabase
        .from("cat_profiles")
        .insert({ user_id: user.id, ...toRow(cleanCatProfile(profile)) })
        .select(CAT_COLUMNS)
        .single();

      if (error || !data) {
        // 23505 = the old one-cat-per-account constraint is still in place
        return error?.code === "23505"
          ? { ok: false, error: "The database still allows one cat only. Apply the multi-cat migration first." }
          : notSaved;
      }

      const cat = fromRow(data);
      setCats((prev) => [...prev, cat]);
      selectCat(cat.id);
      await shareStationName(user.id, cat.stationName);
      return { ok: true };
    } catch {
      return notSaved;
    }
  };

  const updateCat = async (catId: string, profile: CatProfile): Promise<SaveResult> => {
    if (!user) return notSaved;
    try {
      const { data, error } = await supabase
        .from("cat_profiles")
        .update(toRow(cleanCatProfile(profile)))
        .eq("id", catId)
        .select(CAT_COLUMNS)
        .single();

      if (error || !data) return notSaved;

      const cat = fromRow(data);
      setCats((prev) => prev.map((c) => (c.id === catId ? cat : c)));
      await shareStationName(user.id, cat.stationName);
      return { ok: true };
    } catch {
      return notSaved;
    }
  };

  const deleteCat = async (catId: string): Promise<SaveResult> => {
    if (!user) return notSaved;
    if (cats.length <= 1) return { ok: false, error: "Keep at least one cat on the account." };
    try {
      const { data, error } = await supabase.from("cat_profiles").delete().eq("id", catId).select("id");
      if (error || !data?.length) return notSaved;
      setCats((prev) => prev.filter((c) => c.id !== catId));
      return { ok: true };
    } catch {
      return notSaved;
    }
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      /* ignore */
    }
    setUser(null);
    setSession(null);
    setCats([]);
    try {
      localStorage.removeItem("pawstation-cat-profile");
    } catch {
      /* ignore */
    }
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/dashboard")) {
      window.location.href = "/";
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        loading,
        cats,
        catProfile,
        selectCat,
        addCat,
        updateCat,
        deleteCat,
        isAuthModalOpen,
        authModalMode,
        openAuthModal,
        closeAuthModal,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
