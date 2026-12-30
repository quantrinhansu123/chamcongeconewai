-- Apply after 004. Existing punches and approved reviews remain intact.
begin;
set local lock_timeout='5s';
create table if not exists public.clock_schedules (
    employee_id text not null,
    effective_from date not null,
    settings jsonb not null,
    primary key (employee_id,effective_from)
);
alter table public.clock_schedules enable row level security;
revoke all on public.clock_schedules from public, anon, authenticated;
grant select,insert,update on public.clock_schedules to service_role;
alter table public.attendance
    add column if not exists overtime_start timestamptz,
    add column if not exists overtime_end timestamptz;
alter table public.attendance drop constraint if exists overtime_order,
    add constraint overtime_order check (
        (overtime_start is null or (departed_at is not null and overtime_start>=departed_at))
        and (overtime_end is null or (overtime_start is not null and overtime_end>overtime_start))
    );
alter table public.punch_requests drop constraint if exists punch_requests_action_check,
    add constraint punch_requests_action_check check (action in ('in','out','ot_in','ot_out'));

create or replace function public.attendance_receipt(p_request public.punch_requests, p_employee public.employees,
    p_attendance public.attendance, p_changed boolean)
returns jsonb language sql stable set search_path=public as $$
    select jsonb_build_object(
        'faces',p_request.context->'faces',
        'attendance_updated',case when p_changed then jsonb_build_array(p_employee.employee_id) else '[]'::jsonb end,
        'attendance',jsonb_build_array(jsonb_build_object(
            'employee_id',p_employee.employee_id,'name',p_employee.name,'is_arrive',p_attendance.arrived_at is not null,
            'arrived_at',p_attendance.arrived_at,'departed_at',p_attendance.departed_at,
            'requires_reenrollment',not (p_employee.face_model=p_request.model_id or p_employee.face_profiles ? p_request.model_id))
            || case when p_attendance.overtime_start is null then '{}'::jsonb else jsonb_build_object(
                'overtime_start',p_attendance.overtime_start,'overtime_end',p_attendance.overtime_end) end),
        'request_id',p_request.request_id,'status','confirmed','action',p_request.action,'replayed',not p_changed);
$$;

create or replace function public.reserve_attendance_request(p_request_id uuid,p_employee_id text,p_action text,
    p_now timestamptz,p_day date,p_model_id text,p_context jsonb,p_cooldown integer default 30,p_pending_timeout integer default 120)
returns jsonb language plpgsql set search_path=public as $$
declare r public.punch_requests; e public.employees; a public.attendance;
        selected text; duplicate boolean; epoch double precision;
begin
    if p_action not in ('auto','in','out','ot_in','ot_out') then return attendance_error('invalid_action','Loại chấm công không hợp lệ.',422); end if;
    -- Serialize the same request ID AND each employee/day across all application workers.
    perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
    select * into r from punch_requests where request_id=p_request_id;
    if found then
        if r.employee_id<>p_employee_id then return attendance_error('request_conflict','Lượt chấm công đã thuộc nhân viên khác.'); end if;
        if r.status='pending' and r.created_epoch < extract(epoch from p_now)-p_pending_timeout then
            update punch_requests set status='abandoned' where request_id=p_request_id returning * into r;
            return to_jsonb(r);
        end if;
        if r.status='abandoned' then return attendance_error('request_expired','Lượt trước đã hết hạn. Hãy bắt đầu lượt mới.'); end if;
        return to_jsonb(r);
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_employee_id||':'||p_day::text,0));
    epoch := extract(epoch from p_now);
    update punch_requests set status='abandoned' where employee_id=p_employee_id and attendance_date=p_day
        and status='pending' and created_epoch < epoch-p_pending_timeout;
    if exists(select 1 from punch_requests where employee_id=p_employee_id and attendance_date=p_day and status='pending') then
        return attendance_error('punch_pending','Nhân viên đang có lượt chấm công chưa hoàn tất. Vui lòng thử lại.');
    end if;
    select * into e from employees where employee_id=p_employee_id;
    if not found then return attendance_error('employee_not_found','Không tìm thấy nhân viên.',404); end if;
    select * into a from attendance where attendance_date=p_day and employee_id=p_employee_id;
    selected := case when p_action='auto' then case when a.arrived_at is null then 'in' else 'out' end else p_action end;
    if selected='out' and a.arrived_at is null then return attendance_error('arrival_required','Chưa có giờ vào hôm nay.',422); end if;
    if selected='ot_in' and (a.departed_at is null or p_now<a.departed_at) then
        return attendance_error('checkout_required','Cần chấm ra ca trước khi tăng ca.');
    end if;
    if selected='ot_out' and (a.overtime_start is null or p_now<=a.overtime_start) then
        return attendance_error('overtime_required','Chưa có giờ bắt đầu tăng ca hợp lệ.');
    end if;
    duplicate := case selected
        when 'in' then a.arrived_at is not null
        when 'out' then a.departed_at is not null
        when 'ot_in' then a.overtime_start is not null
        when 'ot_out' then a.overtime_end is not null end;
    if p_action='auto' and a.arrived_at is not null and a.departed_at is null and p_now-a.arrived_at < make_interval(secs=>p_cooldown) then
        selected := 'in'; duplicate := true;
    end if;
    insert into punch_requests values(p_request_id,p_employee_id,p_day,selected,
        case when duplicate then 'confirmed' else 'pending' end,p_now,epoch,p_model_id,p_context,null) returning * into r;
    if duplicate then
        update punch_requests set result=attendance_receipt(r,e,a,false) where request_id=p_request_id returning * into r;
    end if;
    return to_jsonb(r);
end;
$$;

-- Allow attendance without storing a camera image. Existing photo references remain unchanged.
create or replace function public.complete_attendance_request(p_request_id uuid,p_photo_path text)
returns jsonb language plpgsql set search_path=public as $$
declare r public.punch_requests; e public.employees; a public.attendance;
        changed boolean; count_changed integer; expected text;
begin
    perform pg_advisory_xact_lock(hashtextextended(p_request_id::text,0));
    select * into r from punch_requests where request_id=p_request_id;
    if not found or r.status='abandoned' then return attendance_error('request_expired','Lượt chấm công không còn hiệu lực.'); end if;
    if r.status='confirmed' then return r.result; end if;
    perform pg_advisory_xact_lock(hashtextextended(r.employee_id||':'||r.attendance_date::text,0));
    -- Re-read AFTER the employee/day lock: expiry from another intent may have
    -- abandoned this request while completion waited. Avoid opposite row-lock order.
    select * into r from punch_requests where request_id=p_request_id for update;
    if r.status='abandoned' then return attendance_error('request_expired','Lượt chấm công không còn hiệu lực.'); end if;
    expected := r.attendance_date::text||'/'||r.employee_id||'/'||r.action||'/'||r.request_id::text||'.jpg';
    if p_photo_path is not null and (p_photo_path<>expected or not exists(select 1 from storage.objects where bucket_id='attendance-photos' and name=p_photo_path)) then
        return attendance_error('photo_required','Ảnh minh chứng chưa được lưu.',503);
    end if;
    if r.action='in' then
        insert into attendance(attendance_date,employee_id,is_arrive,arrived_at,last_distance,checkin_photo)
            values(r.attendance_date,r.employee_id,true,r.occurred_at,(r.context->>'distance')::double precision,p_photo_path)
            on conflict(attendance_date,employee_id) do nothing;
    elsif r.action='ot_in' then
        update attendance set overtime_start=r.occurred_at
        where attendance_date=r.attendance_date and employee_id=r.employee_id
            and overtime_start is null and departed_at<=r.occurred_at;
    elsif r.action='ot_out' then
        update attendance set overtime_end=r.occurred_at
        where attendance_date=r.attendance_date and employee_id=r.employee_id
            and overtime_end is null and overtime_start<r.occurred_at;
    else
        update attendance set departed_at=r.occurred_at,last_distance=(r.context->>'distance')::double precision,checkout_photo=p_photo_path
            where attendance_date=r.attendance_date and employee_id=r.employee_id and departed_at is null and arrived_at<=r.occurred_at;
    end if;
    get diagnostics count_changed = row_count;
    changed := count_changed>0;
    select * into a from attendance where attendance_date=r.attendance_date and employee_id=r.employee_id;
    if not found then return attendance_error('arrival_required','Chưa có giờ vào hôm nay.',422); end if;
    select * into e from employees where employee_id=r.employee_id;
    update punch_requests set status='confirmed',result=attendance_receipt(r,e,a,changed) where request_id=p_request_id returning * into r;
    return r.result;
end;
$$;

-- The standalone clock has no ECO directory. On ECO also enforce staff status at commit time.
do $$
begin
    if to_regprocedure('public.eco_guard_punch()') is not null then
        create or replace trigger eco_active_overtime before update of overtime_start, overtime_end
            on public.attendance for each row execute function public.eco_guard_punch();
    end if;
end $$;
notify pgrst, 'reload schema';
commit;
