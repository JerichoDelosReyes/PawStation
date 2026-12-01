-- Migration: Allow several cats per account and link visits to a cat

-- 1. One account may now own many cat profiles
ALTER TABLE public.cat_profiles DROP CONSTRAINT IF EXISTS cat_profiles_user_id_key;

-- 2. Link visits to a cat. NULL means "unassigned".
--    The backfill runs only when the column is first added. At that point each
--    account has at most one cat, so re-running never reassigns later visits.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'cat_visits' AND column_name = 'cat_id'
    ) THEN
        ALTER TABLE public.cat_visits
            ADD COLUMN cat_id UUID REFERENCES public.cat_profiles(id) ON DELETE SET NULL;

        UPDATE public.cat_visits AS v
        SET cat_id = p.id
        FROM public.cat_profiles AS p
        WHERE v.user_id = p.user_id;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cat_visits_cat_time ON public.cat_visits (cat_id, visit_start DESC);

-- 3. A visit may only point to a cat owned by the signed-in user.
--    RESTRICTIVE policies apply on top of the existing permissive ones.
DROP POLICY IF EXISTS "Visit cat must belong to user on insert" ON public.cat_visits;
CREATE POLICY "Visit cat must belong to user on insert"
ON public.cat_visits AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (
    cat_id IS NULL OR
    EXISTS (SELECT 1 FROM public.cat_profiles p WHERE p.id = cat_id AND p.user_id = auth.uid())
);

DROP POLICY IF EXISTS "Visit cat must belong to user on update" ON public.cat_visits;
CREATE POLICY "Visit cat must belong to user on update"
ON public.cat_visits AS RESTRICTIVE FOR UPDATE TO authenticated
USING (true)
WITH CHECK (
    cat_id IS NULL OR
    EXISTS (SELECT 1 FROM public.cat_profiles p WHERE p.id = cat_id AND p.user_id = auth.uid())
);
