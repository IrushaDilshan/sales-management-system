-- =====================================================
-- 34_fix_stock_transactions.sql
-- Fix stock_transactions.item_id (UUID) and RLS policies
-- =====================================================

-- 1. If stock_transactions exists with BIGINT item_id (from 14_rep_operations.sql),
--    recreate/alter item_id to UUID matching public.items(id).
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'stock_transactions'
          AND column_name = 'item_id'
          AND data_type = 'bigint'
    ) THEN
        ALTER TABLE public.stock_transactions DROP COLUMN item_id;
        ALTER TABLE public.stock_transactions
            ADD COLUMN item_id UUID REFERENCES public.items(id) ON DELETE CASCADE;
    END IF;
END $$;

-- 2. Ensure table exists with UUID item_id if it wasn't created yet
CREATE TABLE IF NOT EXISTS public.stock_transactions (
    id BIGSERIAL PRIMARY KEY,
    rep_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    item_id UUID REFERENCES public.items(id) ON DELETE CASCADE,
    qty INTEGER NOT NULL,
    type VARCHAR(50) NOT NULL,
    reference TEXT,
    remarks TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Add optional reference / remarks columns if missing
ALTER TABLE public.stock_transactions ADD COLUMN IF NOT EXISTS reference TEXT;
ALTER TABLE public.stock_transactions ADD COLUMN IF NOT EXISTS remarks TEXT;

CREATE INDEX IF NOT EXISTS idx_stock_transactions_rep ON public.stock_transactions (rep_id);
CREATE INDEX IF NOT EXISTS idx_stock_transactions_item ON public.stock_transactions (item_id);

-- 4. Enable RLS & grant authenticated access
ALTER TABLE public.stock_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read stock_transactions" ON public.stock_transactions;
CREATE POLICY "Authenticated read stock_transactions" ON public.stock_transactions
    FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated insert stock_transactions" ON public.stock_transactions;
CREATE POLICY "Authenticated insert stock_transactions" ON public.stock_transactions
    FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated update stock_transactions" ON public.stock_transactions;
CREATE POLICY "Authenticated update stock_transactions" ON public.stock_transactions
    FOR UPDATE USING (auth.role() = 'authenticated');
