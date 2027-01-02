import asyncio
import calendar
from hashlib import sha256
import secrets
from contextlib import asynccontextmanager
from datetime import date as Date
import hmac
import json
import logging
import os
from pathlib import Path
from time import perf_counter
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from backend.logging_config import configure_logging

from .errors import AppError
from .monitor import Monitor
from .photos import LocalPhotos, SupabasePhotos
from .quality import quality_policy
from .service import AttendanceApplication, PersonalSession
from .schemas import (
    AttendanceRecords,
    BatchIdentifyResponse,
    BatchPunchRequest,
    BatchPunchResponse,
    EmployeeAttendance,
    EmployeeCreated,
    GalleryStatus,
    EmployeeTimesheet,
    IdentifyResponse,
    IdentifyStatus,
    LogoutResponse,
    MonthlyTimesheet,
    DeviceInput,
    ReviewInput,
    Schedule,
    PersonalPunchRequest,
    PersonalMonthlySummary,
    PersonalSessionProfile,
    RecognitionResponse,
    PendingRequest,
    Session,
    QualityPolicy,
    EnrollmentValidation,
)
from .settings import Settings
from .store import SqliteStore
from .supabase import SupabaseStore, create_client
from .vision import Vision

logger = logging.getLogger(__name__)


class BodyLimit:
    def __init__(self, app, limit: int):
        self.app, self.limit = app, limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        try:
            length = int(headers.get(b"content-length", b"0"))
        except ValueError:
            length = self.limit + 1
        if length > self.limit:
            return await JSONResponse(
                {"code": "upload_too_large", "detail": "Tổng dung lượng ảnh quá lớn."}, status_code=413
            )(scope, receive, send)
        received = 0

        async def bounded_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.limit:
                    raise HTTPException(413, "Tổng dung lượng ảnh quá lớn.")
            return message

        return await self.app(scope, bounded_receive, send)


def build_core(settings, *, vision=None, store=None, photos=None, clock=None):
    if store is None:
        if settings.storage_backend == "postgres":
            from .postgres import PostgresStore

            store = PostgresStore(settings.postgres_url, cooldown=settings.min_punch_interval_seconds,
                                  pending_timeout=settings.pending_timeout_seconds)
        elif settings.storage_backend == "supabase":
            client = create_client(settings.supabase_url, settings.supabase_secret_key)
            store = SupabaseStore(
                client, cooldown=settings.min_punch_interval_seconds, pending_timeout=settings.pending_timeout_seconds
            )
            photos = photos or SupabasePhotos(client)
        else:
            store = SqliteStore(
                settings.data_dir / "attendance.sqlite3",
                cooldown=settings.min_punch_interval_seconds,
                pending_timeout=settings.pending_timeout_seconds,
            )
    photos = photos or LocalPhotos(settings.data_dir / "photos")
    return AttendanceApplication(settings, store, photos, vision or Vision(settings), clock)


def create_app(settings: Settings | None = None, *, vision=None, store=None, photos=None, clock=None):
    settings = settings or Settings.from_env()
    # ECO owns both identity and photo updates. Only standalone SQLite has
    # local enrollment routes, even for users with a clock admin key.
    local_enrollment = settings.storage_backend == "sqlite" and not isinstance(store, SupabaseStore)

    @asynccontextmanager
    async def lifespan(application):
        configure_logging(settings.log_level)
        core = build_core(settings, vision=vision, store=store, photos=photos, clock=clock)
        application.state.core = core
        try:
            await asyncio.to_thread(core.warm_up)
            logger.info(
                "runtime_ready | engine=%s | storage=%s | employees=%d",
                settings.engine,
                settings.storage_backend,
                len(core.gallery.snapshot().employees),
            )

            yield
        finally:
            core.close()

    monitor = Monitor()
    application = FastAPI(title="Attendly Attendance API", version="0.2.0", lifespan=lifespan)

    @application.exception_handler(AppError)
    async def application_error(request, error: AppError):
        return JSONResponse(
            {
                "code": error.code,
                "detail": error.message,
                **({"image_index": error.image_index} if error.image_index is not None else {}),
            },
            status_code=error.status,
            headers={"Retry-After": "1"} if error.status in {429, 503} else None,
        )

    @application.exception_handler(Exception)
    async def unexpected_error(request, error):
        logger.error("request_failed | type=%s", type(error).__name__)
        return JSONResponse(
            {"code": "internal_error", "detail": "Máy chủ chưa xử lý được yêu cầu. Vui lòng thử lại."}, status_code=500
        )

    @application.middleware("http")
    async def request_headers(request: Request, call_next):
        start = perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            monitor.record(request.url.path, 500, (perf_counter()-start)*1000)
            raise
        monitor.record(request.url.path, response.status_code, (perf_counter()-start)*1000,
                       getattr(request.state, "matched", False))
        response.headers.update(
            {
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
            }
        )
        if request.url.path == "/api/session" and os.getenv("CLOCK_REVISION"):
            response.headers["X-Eco-Revision"] = os.environ["CLOCK_REVISION"][:12]
        response.headers["Server-Timing"] = f"total;dur={(perf_counter() - start) * 1000:.1f}"
        logger.info(
            "http_completed | method=%s | route=%s | status=%d | duration_ms=%.1f",
            request.method,
            request.scope.get("route").path if request.scope.get("route") else "unknown",
            response.status_code,
            (perf_counter() - start) * 1000,
        )
        return response

    def role(request: Request):
        if not settings.admin_key:
            return "admin"
        value = request.headers.get("authorization", "")
        if not value:
            # Opt-in public kiosk (FACE_PUBLIC_KIOSK=true) or local development without a separate
            # kiosk key allows unauthenticated requests as kiosk only; admin and personal routes keep their checks.
            if settings.public_kiosk or (settings.environment == "development" and not settings.kiosk_key):
                return "kiosk"
            raise AppError("authentication_required", "Nhập mã truy cập của trạm để tiếp tục.", 401)
        token = value[7:] if value.startswith("Bearer ") else ""
        if hmac.compare_digest(token.encode(), settings.admin_key.encode()):
            return "admin"
        if token.startswith("station_") and len(token) == 72:
            store = request.app.state.core.store
            devices = isinstance(store, SupabaseStore) and store._call("GET", "eco_clock_devices", params={
                "select": "id", "digest": "eq." + sha256(token.encode()).hexdigest(), "revoked_at": "is.null", "limit": 1,
            })
            if devices:
                request.state.device_id = devices[0]["id"]
                return "kiosk"
        if settings.kiosk_key and hmac.compare_digest(token.encode(), settings.kiosk_key.encode()):
            return "kiosk"
        raise AppError("authentication_required", "Mã truy cập không đúng. Vui lòng kiểm tra lại.", 401)

    def admin(current: Annotated[str, Depends(role)]):
        if current != "admin":
            raise AppError("admin_required", "Chỉ quản trị viên được thực hiện thao tác này.", 403)

    def core(request: Request):
        return request.app.state.core

    def personal_session(
        request: Request,
        current: Annotated[AttendanceApplication, Depends(core)],
        user: Annotated[str, Depends(role)],
    ) -> PersonalSession:
        return current.require_personal_session(request.headers.get("x-employee-session"), user)

    def date_range(today: Date, start: Date | None, end: Date | None) -> tuple[Date, Date]:
        start, end = start or end or today, end or start or today
        if start > end:
            raise AppError("invalid_range", "Ngày bắt đầu không được sau ngày kết thúc.", 422)
        if (end - start).days > 92:
            raise AppError("range_too_large", "Chỉ xem tối đa 93 ngày mỗi lần.", 422)
        return start, end

    def read_images(files: list[UploadFile]):
        try:
            if not 1 <= len(files) <= 5:
                raise AppError("image_count", "Chọn từ 1 đến 5 ảnh.")
            result = []
            for index, file in enumerate(files):
                filename = Path((file.filename or "").replace("\\", "/")).name[:160]
                if Path(filename).suffix.lower() not in {".jpg", ".jpeg", ".png"} or file.content_type not in {
                    "image/jpeg",
                    "image/png",
                }:
                    raise AppError("image_type", "Chỉ nhận ảnh JPG hoặc PNG.", 415, image_index=index)
                raw = file.file.read(settings.max_upload_bytes + 1)
                if len(raw) > settings.max_upload_bytes:
                    raise AppError("upload_too_large", "Mỗi ảnh được phép tối đa 5 MB.", 413, image_index=index)
                if not raw:
                    raise AppError("empty_image", "Tệp ảnh rỗng.", image_index=index)
                result.append((filename, raw))
            return result
        finally:
            for file in files:
                file.file.close()

    @application.head("/healthz", include_in_schema=False)
    @application.get("/healthz")
    def health():
        return {"status": "ok"}

    def poses(raw: str):
        try:
            if len(raw) > 256:
                raise ValueError("too many poses")
            value = json.loads(raw) if raw else None
            if value is not None and (
                not isinstance(value, list) or len(value) > 5 or any(not isinstance(item, str) for item in value)
            ):
                raise ValueError("invalid poses")
            return value
        except (ValueError, TypeError) as error:
            raise AppError("pose_set", "Danh sách góc khuôn mặt không hợp lệ.") from error

    @application.get("/readyz")
    def ready(current: Annotated[AttendanceApplication, Depends(core)]):
        # Render and Docker probe this endpoint frequently. Startup already loaded the store.
        current.gallery.snapshot()
        if not current.vision.ready:
            raise AppError("models_unavailable", "Bộ nhận diện chưa sẵn sàng.", 503)
        return {"status": "ready"}

    @application.get("/api/session", response_model=Session, response_model_exclude_unset=True)
    def session(current: Annotated[str, Depends(role)]):
        return {
            "role": current,
            **({"monitoring": True} if settings.storage_backend == "postgres" else {}),
            "authentication_required": bool(settings.admin_key),
            "can_enroll_locally": current == "admin" and local_enrollment,
            **({"can_sync_faces": True} if current == "admin" and not local_enrollment else {}),
        }

    @application.post("/api/station/pulse", dependencies=[Depends(role)])
    def station_pulse(request: Request, camera: bool):
        if device := getattr(request.state, "device_id", None):
            monitor.pulse(device, camera)
        return {"ok": True}

    @application.get("/api/operations", dependencies=[Depends(admin)])
    def operations(request: Request):
        return monitor.snapshot(stations(request))

    @application.get("/api/gallery", dependencies=[Depends(admin)], response_model=GalleryStatus)
    def gallery_status(current: Annotated[AttendanceApplication, Depends(core)]):
        return current.gallery.status()

    @application.post("/api/gallery/sync", dependencies=[Depends(admin)], response_model=GalleryStatus)
    def sync_gallery(current: Annotated[AttendanceApplication, Depends(core)]):
        return current.sync_gallery()

    @application.get("/api/enrollment/policy", dependencies=[Depends(admin)], response_model=QualityPolicy)
    def enrollment_policy():
        return quality_policy(settings)

    @application.post("/api/enrollment/validate", dependencies=[Depends(admin)], response_model=EnrollmentValidation)
    def validate_enrollment(
        current: Annotated[AttendanceApplication, Depends(core)],
        image: Annotated[UploadFile, File()],
        consent: Annotated[bool, Form()] = False,
        pose: Annotated[Literal["front", "left", "right", "up", "down"], Form()] = "front",
        reference: Annotated[UploadFile | None, File()] = None,
    ):
        images = read_images([image] + ([reference] if reference else []))
        return current.validate_enrollment(images[0][1], consent, pose, images[1][1] if reference else None)

    @application.get("/api/identify/status", dependencies=[Depends(role)], response_model=IdentifyStatus)
    def identify_status(current: Annotated[AttendanceApplication, Depends(core)]):
        return current.identify_status()

    @application.post("/api/identify", response_model=IdentifyResponse)
    def identify(
        current: Annotated[AttendanceApplication, Depends(core)],
        user: Annotated[str, Depends(role)],
        image: Annotated[UploadFile, File()],
    ):
        return current.identify(read_images([image])[0][1], user)

    @application.post("/api/identify/batch", response_model=BatchIdentifyResponse)
    def identify_batch(
        request: Request,
        current: Annotated[AttendanceApplication, Depends(core)],
        user: Annotated[str, Depends(role)],
        image: Annotated[UploadFile, File()],
    ):
        result = current.identify_batch(read_images([image])[0][1], user)
        request.state.matched = bool(result["identified"])
        return result

    @application.get("/api/me", response_model=PersonalSessionProfile)
    def personal_profile(
        current: Annotated[AttendanceApplication, Depends(core)],
        active: Annotated[PersonalSession, Depends(personal_session)],
    ):
        return current.personal_profile(active)

    @application.get("/api/me/attendance/records", response_model=AttendanceRecords)
    def personal_attendance_records(
        current: Annotated[AttendanceApplication, Depends(core)],
        active: Annotated[PersonalSession, Depends(personal_session)],
        start: Date | None = None,
        end: Date | None = None,
    ):
        start, end = date_range(current.clock().date(), start, end)
        return current.personal_attendance_records(active, start.isoformat(), end.isoformat(), 500)

    @application.get("/api/me/attendance/summary", response_model=PersonalMonthlySummary)
    def personal_attendance_summary(
        current: Annotated[AttendanceApplication, Depends(core)],
        active: Annotated[PersonalSession, Depends(personal_session)],
        month: str | None = None,
    ):
        return current.personal_monthly_summary(active, month)

    @application.post("/api/me/punch", response_model=RecognitionResponse)
    def personal_punch(
        payload: PersonalPunchRequest,
        current: Annotated[AttendanceApplication, Depends(core)],
        active: Annotated[PersonalSession, Depends(personal_session)],
    ):
        return current.personal_punch(active, str(payload.request_id), payload.action)

    @application.post("/api/me/punch/batch", response_model=BatchPunchResponse)
    def personal_punch_batch(
        payload: BatchPunchRequest,
        current: Annotated[AttendanceApplication, Depends(core)],
        user: Annotated[str, Depends(role)],
    ):
        return current.personal_punch_batch(
            [dict(session_token=item.session_token, request_id=str(item.request_id)) for item in payload.items],
            payload.action,
            user,
        )

    @application.get(
        "/api/me/punch-requests/{request_id}",
        response_model=RecognitionResponse | PendingRequest,
    )
    def personal_receipt(
        request_id: UUID,
        current: Annotated[AttendanceApplication, Depends(core)],
        active: Annotated[PersonalSession, Depends(personal_session)],
    ):
        return current.personal_request_status(active, str(request_id)) or {
            "request_id": str(request_id),
            "status": "not_found",
        }

    @application.post("/api/me/logout", response_model=LogoutResponse)
    def personal_logout(
        request: Request,
        current: Annotated[AttendanceApplication, Depends(core)],
        user: Annotated[str, Depends(role)],
    ):
        return current.revoke_personal_session(request.headers.get("x-employee-session"), user)

    @application.get("/api/employees", dependencies=[Depends(admin)], response_model=list[EmployeeAttendance], response_model_exclude_unset=True)
    def employees(current: Annotated[AttendanceApplication, Depends(core)]):
        return current.employees()

    @application.get("/api/attendance", dependencies=[Depends(admin)], response_model=list[EmployeeAttendance], response_model_exclude_unset=True)
    def attendance(current: Annotated[AttendanceApplication, Depends(core)], date: Date | None = None):
        return current.employees(date.isoformat() if date else None)

    @application.get("/api/attendance/records", dependencies=[Depends(admin)], response_model=AttendanceRecords)
    def attendance_records(
        current: Annotated[AttendanceApplication, Depends(core)],
        start: Date | None = None,
        end: Date | None = None,
    ):
        start, end = date_range(current.clock().date(), start, end)
        return current.attendance_records(start.isoformat(), end.isoformat(), 500)

    def eco_store(request: Request):
        store = request.app.state.core.store
        if not isinstance(store, SupabaseStore):
            raise AppError("eco_required", "Chức năng cần kết nối ECO.", 409)
        return store

    @application.post("/api/eco/face", response_model=EmployeeCreated)
    def eco_face(
        request: Request, current: Annotated[AttendanceApplication, Depends(core)],
        image: Annotated[list[UploadFile], File()], consent: Annotated[bool, Form()] = False,
    ):
        token = request.headers.get("x-eco-ticket", "")
        if len(token) != 64:
            raise AppError("ticket", "Phiên đăng ký không hợp lệ.", 403)
        target = eco_store(request)._call(
            "POST", "rpc/eco_claim_face", payload={"p_digest": sha256(token.encode()).hexdigest()}
        )
        if not target:
            raise AppError("ticket", "Phiên đã hết hạn hoặc nhân sự chưa hoạt động.", 403)
        key = target["employee_id"]
        return current.enroll(target["name"], read_images(image), consent, key if target["enrolled"] else None,
                              new_employee_id=None if target["enrolled"] else key)

    @application.get("/api/stations", dependencies=[Depends(admin)])
    def stations(request: Request):
        return eco_store(request)._call("GET", "eco_clock_devices", params={
            "select": "id,label,created_at", "revoked_at": "is.null", "order": "id.desc",
        })

    @application.post("/api/stations", dependencies=[Depends(admin)])
    def register_station(request: Request, device: DeviceInput):
        if not settings.admin_key or not device.label.strip():
            raise AppError("device", "Cần có mã quản trị và tên trạm.", 422)
        token = "station_" + secrets.token_hex(32)
        row = eco_store(request)._call("POST", "eco_clock_devices", payload={
            "digest": sha256(token.encode()).hexdigest(), "label": device.label.strip(),
        })
        return {"token": token, "id": row[0]["id"]}

    @application.post("/api/stations/{device_id}/revoke", dependencies=[Depends(admin)])
    def revoke_station(request: Request, device_id: int):
        eco_store(request)._call("PATCH", "eco_clock_devices", params={"id": f"eq.{device_id}"},
                                 payload={"revoked_at": request.app.state.core.clock().isoformat()})
        return {"revoked": True}

    @application.get("/api/attendance/schedule", dependencies=[Depends(admin)])
    def schedules(current: Annotated[AttendanceApplication, Depends(core)], employee_id: str):
        return current.employee_schedules(employee_id)

    @application.post("/api/attendance/schedule", dependencies=[Depends(admin)])
    def schedule(current: Annotated[AttendanceApplication, Depends(core)], employee_id: str, data: Schedule):
        if current._snapshot_employee(employee_id) is None:
            raise AppError("employee_not_found", "Không tìm thấy nhân viên.", 404)
        current.store.save_schedule(employee_id, data.model_dump(mode="json"))
        return data

    @application.post("/api/attendance/timesheet/review", dependencies=[Depends(admin)])
    def review(request: Request, current: Annotated[AttendanceApplication, Depends(core)],
               employee_id: str, month: str, data: ReviewInput):
        _, start, _ = current._month_range(current._timesheet_now().date(), month)
        days = calendar.monthrange(start.year, start.month)[1]
        if data.work_days > days or data.leave_days > days or data.overtime_hours > days * 24:
            raise AppError("range", "Giá trị vượt số ngày hoặc số giờ trong tháng.", 422)
        if any(round(n, 2) != n for n in [data.work_days, data.leave_days, data.overtime_hours]):
            raise AppError("precision", "Chỉ nhập tối đa hai chữ số thập phân.", 422)
        result = eco_store(request)._call("POST", "rpc/eco_save_review", payload={
            "p_employee": employee_id, "p_month": month, "p_revision": data.revision,
            "p_values": data.model_dump(exclude={"revision"}),
        })
        return {"id": result["id"], "approved": result["approved"]}

    @application.get("/api/attendance/timesheet", dependencies=[Depends(admin)], response_model=MonthlyTimesheet,
                     response_model_exclude_unset=True)
    def monthly_timesheet(current: Annotated[AttendanceApplication, Depends(core)], month: str | None = None):
        return current.monthly_timesheet(month)

    @application.get(
        "/api/attendance/timesheet/employee", dependencies=[Depends(admin)], response_model=EmployeeTimesheet
    )
    def employee_timesheet(
        current: Annotated[AttendanceApplication, Depends(core)], employee_id: str, month: str | None = None
    ):
        return current.timesheet_employee(employee_id, month)

    if local_enrollment:
        @application.post("/api/employees", status_code=201, dependencies=[Depends(admin)], response_model=EmployeeCreated)
        def enroll(
            current: Annotated[AttendanceApplication, Depends(core)],
            name: Annotated[str, Form()],
            image: Annotated[list[UploadFile], File()],
            consent: Annotated[bool, Form()] = False,
            capture_mode: Annotated[Literal["upload", "guided"], Form()] = "upload",
            pose_labels: Annotated[str, Form()] = "",
            employee_code: Annotated[str | None, Form()] = None,
        ):
            return current.enroll(
                name, read_images(image), consent, new_employee_id=employee_code, capture_mode=capture_mode, pose_labels=poses(pose_labels)
            )

        @application.put("/api/employees/{employee_id}/face", dependencies=[Depends(admin)], response_model=EmployeeCreated)
        def reenroll(
            employee_id: str,
            current: Annotated[AttendanceApplication, Depends(core)],
            name: Annotated[str, Form()],
            image: Annotated[list[UploadFile], File()],
            consent: Annotated[bool, Form()] = False,
            capture_mode: Annotated[Literal["upload", "guided"], Form()] = "upload",
            pose_labels: Annotated[str, Form()] = "",
        ):
            return current.enroll(
                name, read_images(image), consent, employee_id, capture_mode=capture_mode, pose_labels=poses(pose_labels)
            )

    @application.post("/api/recognize", dependencies=[Depends(admin)], response_model=RecognitionResponse)
    def recognize(
        current: Annotated[AttendanceApplication, Depends(core)],
        image: Annotated[UploadFile, File()],
        request_id: Annotated[UUID, Form()],
        action: Annotated[Literal["auto", "in", "out", "ot_in", "ot_out"], Form()] = "auto",
    ):
        return current.recognize(read_images([image])[0][1], str(request_id), action)

    @application.get(
        "/api/recognition-requests/{request_id}",
        dependencies=[Depends(admin)],
        response_model=RecognitionResponse | PendingRequest,
    )
    def receipt(request_id: UUID, current: Annotated[AttendanceApplication, Depends(core)]):
        return current.request_status(str(request_id)) or {"request_id": str(request_id), "status": "not_found"}

    application.add_middleware(BodyLimit, limit=settings.max_upload_bytes * 5 + 1024 * 1024)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Employee-Session"],
    )
    return application


app = create_app()
