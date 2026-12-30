"""Pooled server-only REST transport. Writes are never automatically retried."""

from datetime import datetime
import json

import httpx

from .errors import AppError, unavailable


def create_client(url: str, secret: str) -> httpx.Client:
    return httpx.Client(
        base_url=url.rstrip("/"),
        headers={"apikey": secret, "Authorization": f"Bearer {secret}"},
        timeout=httpx.Timeout(10, connect=3, pool=2),
        limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
        follow_redirects=False,
    )


class SupabaseStore:
    def __init__(self, client: httpx.Client, *, cooldown=30, pending_timeout=120):
        self.client, self.cooldown, self.pending_timeout = client, cooldown, pending_timeout

    def _call(self, method: str, path: str, *, params=None, payload=None):
        try:
            prefer = "return=representation"
            if path == "clock_schedules" and method == "POST":
                prefer += ",resolution=merge-duplicates"
            response = self.client.request(
                method, "/rest/v1/" + path, params=params, json=payload, headers={"Prefer": prefer}
            )
            if response.status_code == 409 and path == "employees":
                raise AppError("duplicate_employee", "Tên hoặc mã nhân viên đã tồn tại.", 409)
            if response.is_error and 'eco_staff_inactive' in response.text:
                raise AppError('inactive', 'Nhân viên đã ngừng hoạt động.', 403)
            response.raise_for_status()
            body = response.json()
            if isinstance(body, dict) and "error" in body:
                error = body["error"]
                raise AppError(error["code"], error["message"], int(error.get("status", 409)))
            return body
        except (httpx.HTTPError, ValueError) as error:
            raise unavailable() from error

    def close(self):
        self.client.close()

    def check_health(self):
        self._call("GET", "employees", params={"select": "employee_id", "limit": "1"})

    def list_employees(self):
        """Directory and version stamps only. Gallery requests missing templates separately."""
        result, offset = [], 0
        while True:
            rows = self._call(
                "GET",
                "eco_clock_directory",
                params={
                    "select": "eco_code,active,enrolled,hire_date,termination_date,employee_id,name,created_at,face_model,face_updated_at",
                    "eco_code": "not.is.null",
                    "order": "created_at.asc,employee_id.asc",
                    "limit": "500",
                    "offset": str(offset),
                },
            )
            if not isinstance(rows, list):
                raise unavailable()
            result.extend(rows)
            if len(rows) < 500:
                return result
            offset += 500

    def load_faces(self, employees):
        # Bound both URL size and peak JSON memory on the small Render instance.
        for offset in range(0, len(employees), 25):
            batch = {e["employee_id"]: e for e in employees[offset : offset + 25]}
            keys = ",".join(json.dumps(key, ensure_ascii=False) for key in batch)
            rows = self._call("GET", "eco_clock_directory", params={
                "select": "employee_id,face_updated_at,face_model,face_encoding,face_templates,face_profiles",
                "employee_id": f"in.({keys})", "active": "is.true", "enrolled": "is.true", "eco_code": "not.is.null",
            })
            if not isinstance(rows, list):
                raise unavailable()
            for row in rows:
                target = batch.pop(row["employee_id"], None)
                if (target is None or row["face_updated_at"] != target["face_updated_at"]
                        or row["face_model"] != target["face_model"]):
                    raise unavailable()
                target.update(row)
            if batch:
                # Do not publish a partial or mixed-version gallery.
                raise unavailable()

    def is_current_employee(self, employee):
        """Verify revocation, employment dates and face replacement without retrieving any vectors."""
        rows = self._call("GET", "eco_clock_directory", params={
            "select": "employee_id", "employee_id": "eq." + employee["employee_id"],
            "eco_code": "eq." + employee["eco_code"], "active": "is.true", "enrolled": "is.true",
            "face_updated_at": "eq." + employee["face_updated_at"] if employee["face_updated_at"] else "is.null",
            "limit": "1",
        })
        return rows == [{"employee_id": employee["employee_id"]}]

    def schedules(self, employee_id=None):
        result = {}
        offset = 0
        while True:
            params = {"order": "employee_id.asc,effective_from.desc", "offset": offset, "limit": 500}
            if employee_id:
                params["employee_id"] = f"eq.{employee_id}"
            rows = self._call("GET", "clock_schedules", params=params)
            for row in rows:
                result.setdefault(row["employee_id"], []).append(
                    {**row["settings"], "effective_from": row["effective_from"]}
                )
            if len(rows) < 500:
                return result
            offset += len(rows)

    def save_schedule(self, employee_id, data):
        self._call("POST", "clock_schedules", payload={
            "employee_id": employee_id, "effective_from": data["effective_from"],
            "settings": {k: v for k, v in data.items() if k != "effective_from"},
        })

    def reviews(self, month):
        result = {}
        offset = 0
        while True:
            rows = self._call("GET", "eco_latest_reviews", params={
                "select": "employee_id,id,work_days,overtime_hours,late_minutes,early_leave_minutes,leave_days,approved,note",
                "payroll_month": f"eq.{month}", "order": "id.asc", "limit": 500, "offset": offset,
            })
            for item in rows:
                result[item.pop("employee_id")] = item
            if len(rows) < 500:
                return result
            offset += len(rows)

    def create_employee(self, employee):
        rows = self._call("POST", "employees", payload=employee)
        if not isinstance(rows, list) or len(rows) != 1:
            raise unavailable()
        return rows[0]

    def update_face(self, employee_id, changes):
        return self._call(
            "POST", "rpc/update_employee_face", payload={"p_employee_id": employee_id, "p_changes": changes}
        )

    def list_attendance(self, day):
        rows = self._call(
            "GET",
            "attendance",
            params={
                "select": "attendance_date,employee_id,arrived_at,departed_at,overtime_start,overtime_end",
                "attendance_date": f"eq.{day}",
                "order": "arrived_at.asc",
                "limit": "1000",
            },
        )
        if not isinstance(rows, list):
            raise unavailable()
        return rows

    def get_employee_attendance(self, day, employee_id):
        rows = self._call(
            "GET",
            "attendance",
            params=[
                ("select", "attendance_date,employee_id,arrived_at,departed_at,overtime_start,overtime_end"),
                ("attendance_date", f"eq.{day}"),
                ("employee_id", f"eq.{employee_id}"),
                ("limit", "1"),
            ],
        )
        if not isinstance(rows, list):
            raise unavailable()
        return rows[0] if rows else None

    def list_attendance_range(self, start, end, limit, *, employee_id=None, offset=0):
        params = [
            ("select", "attendance_date,employee_id,arrived_at,departed_at,overtime_start,overtime_end"),
            ("attendance_date", f"gte.{start}"),
            ("attendance_date", f"lte.{end}"),
            ("order", "attendance_date.desc,arrived_at.desc,employee_id.asc"),
            ("limit", str(limit)),
        ]
        if employee_id is not None:
            params.append(("employee_id", f"eq.{employee_id}"))
        if offset:
            params.append(("offset", str(offset)))
        rows = self._call("GET", "attendance", params=params)
        if not isinstance(rows, list):
            raise unavailable()
        return rows

    def get_request(self, request_id):
        rows = self._call(
            "GET", "punch_requests", params={"select": "*", "request_id": f"eq.{request_id}", "limit": "1"}
        )
        if not isinstance(rows, list):
            raise unavailable()
        return rows[0] if rows else None

    def reserve(self, request_id: str, employee_id: str, action: str, now: datetime, model_id: str, context: dict):
        return self._call(
            "POST",
            "rpc/reserve_attendance_request",
            payload=dict(
                p_request_id=request_id,
                p_employee_id=employee_id,
                p_action=action,
                p_now=now.isoformat(),
                p_day=now.date().isoformat(),
                p_model_id=model_id,
                p_context=context,
                p_cooldown=self.cooldown,
                p_pending_timeout=self.pending_timeout,
            ),
        )

    def expire_request(self, request_id, now):
        return self._call(
            "POST",
            "rpc/expire_attendance_request",
            payload={"p_request_id": request_id, "p_now": now.isoformat(), "p_timeout": self.pending_timeout},
        )

    def complete(self, request_id, photo_path):
        return self._call(
            "POST", "rpc/complete_attendance_request", payload={"p_request_id": request_id, "p_photo_path": photo_path}
        )
