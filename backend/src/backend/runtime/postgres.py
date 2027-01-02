"""Native Supabase Postgres transport. Only the clock queries below are accepted."""
import json
from threading import Lock
from time import monotonic

import psycopg
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool, PoolTimeout

from .errors import AppError, unavailable
from .supabase import SupabaseStore


# Keep all writes in the existing database functions so the receipt and
# staff/payroll rules are identical for both transports.
RPC = {
    "eco_claim_face": ("p_digest",),
    "eco_save_review": ("p_employee", "p_month", "p_revision", "p_values"),
    "update_employee_face": ("p_employee_id", "p_changes"),
    "reserve_attendance_request": ("p_request_id", "p_employee_id", "p_action", "p_now", "p_day",
                                   "p_model_id", "p_context", "p_cooldown", "p_pending_timeout"),
    "complete_attendance_request": ("p_request_id", "p_photo_path"),
    "expire_attendance_request": ("p_request_id", "p_now", "p_timeout"),
}
COLUMNS = ("attendance_date, employee_id, arrived_at, departed_at, overtime_start, overtime_end")


class PostgresStore(SupabaseStore):
    def __init__(self, dsn, **kwargs):
        pool = ConnectionPool(dsn, min_size=1, max_size=4, timeout=4, max_idle=90,
                              kwargs={"prepare_threshold": None, "connect_timeout": 6, "autocommit": True,
                                      "keepalives_idle": 30, "keepalives_interval": 10, "keepalives_count": 3,
                                      "application_name": "eco-clock"})
        super().__init__(pool, **kwargs)
        self._schedule_lock = Lock()
        self._display_hours = {}

    def schedule_for_display(self, employee_id):
        # Never use this cache to authorize a punch, approve payroll or check revocation.
        with self._schedule_lock:
            expires, hours = self._display_hours.get(employee_id, (0, None))
            if expires <= monotonic():
                hours = self.schedules(employee_id).get(employee_id, [])
                self._display_hours[employee_id] = (monotonic() + 30, hours)
            return hours

    def save_schedule(self, employee_id, data):
        with self._schedule_lock:
            super().save_schedule(employee_id, data)
            self._display_hours.pop(employee_id, None)

    def active_attendance(self, day, ids):
        if not ids:
            return {}
        rows = self._list("""select d.employee_id, d.eco_code, d.face_updated_at, a.arrived_at, a.departed_at,
             a.overtime_start,a.overtime_end from eco_clock_directory d
             left join attendance a on a.employee_id=d.employee_id and a.attendance_date=%s
             where d.employee_id=any(%s) and d.active and d.enrolled and d.eco_code is not null""", day, list(ids))
        return {row["employee_id"]: row for row in rows}

    def _rows(self, statement, args=()):
        try:
            with self.client.connection() as conn:
                return [row[0] for row in conn.execute(statement, args).fetchall()]
        except psycopg.errors.UniqueViolation as error:
            raise AppError("duplicate", "Dữ liệu đã tồn tại.", 409) from error
        except (psycopg.Error, PoolTimeout) as error:
            if "eco_staff_inactive" in str(error):
                raise AppError("inactive", "Nhân sự chưa hoạt động.", 403) from error
            raise unavailable() from error

    def _list(self, query, *args):
        return self._rows("select row_to_json(r) from (" + query + ") r", args)

    def _call(self, method, path, *, params=None, payload=None):
        if method == "POST" and path.startswith("rpc/"):
            name = path[4:]
            keys = RPC[name]
            values = [Jsonb(payload[key]) if isinstance(payload[key], dict) else payload[key] for key in keys]
            body = self._rows("select public." + name + "(" + ",".join(["%s"]*len(keys)) + ")", values)[0]
            if isinstance(body, dict) and "error" in body:
                e = body["error"]
                raise AppError(e["code"], e["message"], int(e.get("status", 409)))
            return body
        if path == "eco_clock_devices":
            if method == "GET" and "digest" in params:
                return self._list("select id from eco_clock_devices where digest=%s and revoked_at is null",
                                  params["digest"][3:])
            if method == "GET":
                return self._list("select id,label,created_at from eco_clock_devices where revoked_at is null order by id desc")
            if method == "POST":
                return self._rows("insert into eco_clock_devices(label,digest) values (%s,%s) returning json_build_object('id',id)",
                                  (payload["label"], payload["digest"]))
            if method == "PATCH":
                return self._rows("update eco_clock_devices set revoked_at=%s where id=%s returning id",
                                  (payload["revoked_at"], int(params["id"][3:])))
        if path == "eco_clock_directory" and method == "GET":
            if "eco_code" in params and params["eco_code"].startswith("eq."):
                return self._list("""select employee_id from eco_clock_directory where employee_id=%s
                    and eco_code=%s and active and enrolled and face_updated_at is not distinct from %s::timestamptz""",
                    params["employee_id"][3:], params["eco_code"][3:],
                    None if params["face_updated_at"] == "is.null" else params["face_updated_at"][3:])
            if "employee_id" in params:
                ids = json.loads("[" + params["employee_id"][4:-1] + "]")
                return self._list("""select employee_id,face_updated_at,face_model,face_encoding,face_templates,face_profiles
                    from eco_clock_directory where employee_id=any(%s) and active and enrolled and eco_code is not null""", ids)
            return self._list("""select eco_code,active,enrolled,hire_date,termination_date,employee_id,name,created_at,
                face_model,face_updated_at from eco_clock_directory where eco_code is not null
                order by created_at,employee_id limit 500 offset %s""", params["offset"])
        if path == "employees" and method == "GET":
            return self._list("select employee_id from employees limit 1")
        if path == "employees" and method == "POST":
            return self._rows("""insert into employees(employee_id,name,image_filename,face_encoding,created_at,
                face_model,face_templates,face_profiles,face_updated_at,consented_at)
                values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning row_to_json(employees)""",
                tuple(Jsonb(payload[k]) if k in ("face_templates", "face_profiles") else payload[k] for k in (
                    "employee_id", "name", "image_filename", "face_encoding", "created_at", "face_model",
                    "face_templates", "face_profiles", "face_updated_at", "consented_at")))
        if path == "clock_schedules":
            if method == "POST":
                return self._rows("""insert into clock_schedules(employee_id,effective_from,settings) values (%s,%s,%s)
                    on conflict(employee_id,effective_from) do update set settings=excluded.settings returning employee_id""",
                    (payload["employee_id"], payload["effective_from"], Jsonb(payload["settings"])))
            return self._list("""select * from clock_schedules where employee_id=coalesce(%s::text,employee_id)
                order by employee_id,effective_from desc limit 500 offset %s""",
                params["employee_id"][3:] if "employee_id" in params else None, params["offset"])
        if path == "eco_latest_reviews":
            return self._list("""select employee_id,id,work_days,overtime_hours,late_minutes,early_leave_minutes,
                leave_days,approved,note from eco_latest_reviews where payroll_month=%s order by id limit 500 offset %s""",
                params["payroll_month"][3:], params["offset"])
        if path == "punch_requests":
            return self._list("select * from punch_requests where request_id=%s", params["request_id"][3:])
        raise ValueError("Unknown attendance operation")

    def record_punch(self, request_id, employee_id, action, now, model_id, context):
        # No camera photo is stored. Run both existing volatile functions in one
        # transaction, retaining the reservation locks through the final receipt.
        result = self._rows("""
            with reservation as materialized (
                select public.reserve_attendance_request(%s,%s,%s,%s,%s,%s,%s,%s,%s) as r
            )
            select case r->>'status'
                when 'pending' then public.complete_attendance_request(%s,null)
                when 'confirmed' then (r->'result') || '{"replayed":true}'::jsonb
                else r end
            from reservation""",
            (request_id, employee_id, action, now, now.date(), model_id, Jsonb(context),
             self.cooldown, self.pending_timeout, request_id))[0]
        if "error" in result:
            e = result["error"]
            raise AppError(e["code"], e["message"], int(e.get("status", 409)))
        if result.get("status") != "confirmed":
            raise AppError("request_expired", "Lượt trước đã hết hạn. Hãy bắt đầu lượt mới.", 409)
        return result

    def list_attendance(self, day):
        return self._list("select " + COLUMNS + " from attendance where attendance_date=%s order by arrived_at", day)

    def list_attendance_range(self, start, end, limit=1000, employee_id=None, offset=0):
        return self._list("select " + COLUMNS + """ from attendance where attendance_date between %s and %s
             and employee_id=coalesce(%s::text,employee_id) order by attendance_date desc,arrived_at desc,employee_id
             limit %s offset %s""", start, end, employee_id, limit, offset)

    def batch_attendance(self, day, ids):
        if not ids:
            return {}
        rows = self._list("select " + COLUMNS + " from attendance where attendance_date=%s and employee_id=any(%s)",
                          day, list(ids))
        return {row["employee_id"]: row for row in rows}

    def get_employee_attendance(self, day, employee_id):
        return self.batch_attendance(day, [employee_id]).get(employee_id)
