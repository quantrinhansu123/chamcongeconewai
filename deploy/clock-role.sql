-- Run as owner once after the ECO attendance migrations. Provision the login password separately.
-- No membership in Supabase's service_role or the public API's authenticator.
CREATE ROLE eco_clock_vps LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS CONNECTION LIMIT 6;
ALTER ROLE eco_clock_vps SET statement_timeout = '12s';
ALTER ROLE eco_clock_vps SET idle_in_transaction_session_timeout = '15s';
ALTER ROLE eco_clock_vps SET search_path = public, pg_temp;
GRANT USAGE ON SCHEMA public, storage TO eco_clock_vps;
GRANT SELECT(bucket_id, name) ON storage.objects TO eco_clock_vps;
GRANT SELECT ON eco_clock_directory, eco_latest_reviews TO eco_clock_vps;
GRANT SELECT(id, full_name, employee_code, hire_date, termination_date, employment_status, created_at)
  ON staff_members TO eco_clock_vps;
GRANT SELECT(staff_member_id, payroll_month) ON staff_salary_payments TO eco_clock_vps;
GRANT SELECT, INSERT, UPDATE ON attendance, punch_requests, employees, clock_schedules, eco_clock_devices TO eco_clock_vps;
GRANT SELECT, INSERT ON eco_clock_reviews TO eco_clock_vps;
GRANT SELECT, DELETE ON eco_face_tickets TO eco_clock_vps;
-- FOR UPDATE in eco_save_review locks a row but cannot reassign the employee.
GRANT SELECT, UPDATE(linked_at) ON eco_clock_links TO eco_clock_vps;
GRANT USAGE ON SEQUENCE eco_clock_devices_id_seq, eco_clock_reviews_id_seq TO eco_clock_vps;
GRANT EXECUTE ON FUNCTION attendance_error(text,text,integer), attendance_receipt(punch_requests,employees,attendance,boolean),
  update_employee_face(text,jsonb), reserve_attendance_request(uuid,text,text,timestamptz,date,text,jsonb,integer,integer),
  expire_attendance_request(uuid,timestamptz,integer), complete_attendance_request(uuid,text),
  eco_save_review(text,text,bigint,jsonb), eco_claim_face(text) TO eco_clock_vps;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['employees','attendance','punch_requests','clock_schedules','eco_clock_devices',
    'eco_clock_links','eco_clock_reviews','eco_face_tickets'] LOOP
    EXECUTE format('CREATE POLICY eco_clock_backend ON public.%I FOR ALL TO eco_clock_vps USING (true) WITH CHECK (true)', relation);
  END LOOP;
END $$;
