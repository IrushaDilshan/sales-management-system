-- =====================================================
-- 35_fix_sales_rls.sql
-- Enable authenticated RLS policies for sales, sale_items, and stock_movements
-- =====================================================

-- 1. sales table
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read sales" ON public.sales;
CREATE POLICY "Authenticated read sales" ON public.sales
    FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated insert sales" ON public.sales;
CREATE POLICY "Authenticated insert sales" ON public.sales
    FOR INSERT WITH CHECK (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated update sales" ON public.sales;
CREATE POLICY "Authenticated update sales" ON public.sales
    FOR UPDATE USING (auth.role() = 'authenticated');

-- 2. sale_items table
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read sale_items" ON public.sale_items;
CREATE POLICY "Authenticated read sale_items" ON public.sale_items
    FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated insert sale_items" ON public.sale_items;
CREATE POLICY "Authenticated insert sale_items" ON public.sale_items
    FOR INSERT WITH CHECK (auth.role() = 'authenticated');

-- 3. stock_movements table (written by mobile sales, transfers, and returns)
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read stock_movements" ON public.stock_movements;
CREATE POLICY "Authenticated read stock_movements" ON public.stock_movements
    FOR SELECT USING (auth.role() = 'authenticated');

DROP POLICY IF EXISTS "Authenticated insert stock_movements" ON public.stock_movements;
CREATE POLICY "Authenticated insert stock_movements" ON public.stock_movements
    FOR INSERT WITH CHECK (auth.role() = 'authenticated');
