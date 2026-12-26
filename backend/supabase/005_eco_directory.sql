-- For ECO installations only. Apply after the ECO clock directory is present.
-- Only the ECO personnel workflow allocates employee IDs. Historical data is
-- never deleted here. Resolve any pre-existing unlinked records before running.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.employees'::regclass AND conname = 'employees_eco_clock_link_fk'
    ) THEN
        ALTER TABLE public.employees ADD CONSTRAINT employees_eco_clock_link_fk
            FOREIGN KEY (employee_id) REFERENCES public.eco_clock_links (employee_id)
            ON DELETE RESTRICT ON UPDATE RESTRICT;
    END IF;
END $$;
