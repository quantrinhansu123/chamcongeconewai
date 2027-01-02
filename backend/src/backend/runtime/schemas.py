"""Public HTTP contracts. Biometric profiles and internal photo paths stay private."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class PublicModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Schedule(PublicModel):
    effective_from: date
    workday_start: str
    workday_end: str
    break_start: str | None
    break_end: str | None
    saturday_start: str | None
    saturday_end: str | None

    @model_validator(mode="after")
    def valid_hours(self):
        import re
        for value in self.model_dump(exclude={"effective_from"}).values():
            if value is not None and not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value):
                raise ValueError("Giờ không hợp lệ.")
        if self.workday_start >= self.workday_end:
            raise ValueError("Giờ ra phải sau giờ vào.")
        if self.break_start is not None or self.break_end is not None:
            if not (self.break_start and self.break_end and
                    self.workday_start < self.break_start < self.break_end < self.workday_end):
                raise ValueError("Giờ nghỉ phải nằm trong ca.")
        if self.saturday_start is not None or self.saturday_end is not None:
            if not (self.saturday_start and self.saturday_end and self.saturday_start < self.saturday_end):
                raise ValueError("Giờ thứ Bảy không hợp lệ.")
        return self


PunchAction = Literal["in", "out", "ot_in", "ot_out"]


class EmployeeAttendance(PublicModel):
    overtime_allowed_from: datetime | None = None
    eco_code: str | None = None
    employee_id: str
    name: str
    is_arrive: bool
    arrived_at: datetime | None
    departed_at: datetime | None
    overtime_start: datetime | None = None
    overtime_end: datetime | None = None
    requires_reenrollment: bool


class GalleryEmployee(PublicModel):
    employee_id: str
    eco_code: str | None
    name: str
    requires_reenrollment: bool


class GalleryStatus(PublicModel):
    synced_at: datetime
    ready_count: int
    employees: list[GalleryEmployee]


class AttendanceRecord(PublicModel):
    attendance_date: date
    employee_id: str
    name: str
    arrived_at: datetime
    departed_at: datetime | None
    overtime_start: datetime | None = None
    overtime_end: datetime | None = None
    shift_start: str | None
    shift_end: str | None
    late_minutes: int | None
    early_leave_minutes: int | None
    work_units: float | None
    overtime_minutes: int
    status: Literal["working", "completed"]


class AttendanceRecords(PublicModel):
    start: date
    end: date
    truncated: bool
    records: list[AttendanceRecord]


class EmployeeCreated(PublicModel):
    employee_id: str
    name: str
    image_filename: str
    template_count: int


class Location(PublicModel):
    top: int
    right: int
    bottom: int
    left: int


class RecognizedFace(PublicModel):
    employee_id: str | None
    name: str
    distance: float | None
    location: Location


class RecognitionResponse(PublicModel):
    faces: list[RecognizedFace]
    attendance_updated: list[str]
    attendance: list[EmployeeAttendance]
    request_id: str
    status: Literal["confirmed", "unmatched"]
    action: PunchAction | None
    replayed: bool


class PendingRequest(PublicModel):
    request_id: str
    status: Literal["pending", "abandoned", "not_found"]


class IdentifyStatus(PublicModel):
    has_employees: bool
    has_compatible_employees: bool
    recognition_mode: Literal["multi", "nearest"] = "nearest"
    max_identify_faces: int = 1


class IdentifyResponse(PublicModel):
    status: Literal["identified", "unmatched"]
    faces: list[RecognizedFace]
    employee: EmployeeAttendance | None
    session_token: str | None
    expires_at: datetime | None


class BatchRecognizedFace(PublicModel):
    employee_id: str | None
    name: str
    distance: float | None
    location: Location
    status: Literal["identified", "unmatched", "spoof", "quality_failed", "ignored"]
    issue: str | None = None


class IdentifiedPerson(PublicModel):
    employee: EmployeeAttendance
    session_token: str
    expires_at: datetime
    distance: float
    location: Location


class BatchIdentifyResponse(PublicModel):
    mode: Literal["multi", "nearest"]
    status: Literal["identified", "unmatched", "spoof_detected", "no_face"]
    faces: list[BatchRecognizedFace]
    identified: list[IdentifiedPerson]
    total_detected: int


class PersonalSessionProfile(PublicModel):
    employee: EmployeeAttendance
    expires_at: datetime


class PersonalMonthlySummary(PublicModel):
    month: str
    start: date
    end: date
    workday_start: str
    workday_end: str
    saturday_start: str
    saturday_end: str
    recorded_days: int
    completed_days: int
    incomplete_days: int
    sunday_recorded_days: int
    work_units: float
    overtime_minutes: int
    open_overtime: int
    full_workdays: int
    half_workdays: int
    late_days: int
    late_minutes: int
    late_seconds: int
    early_leave_days: int
    early_leave_minutes: int
    unrecorded_workdays: int
    evaluated_workdays: int
    evaluation_start: date | None
    evaluation_end: date | None
    employee_created_date: date | None
    today_pending_cutoff: bool
    truncated: bool


class ReviewValues(PublicModel):
    work_days: float = Field(ge=0, le=31)
    overtime_hours: float = Field(ge=0, le=744)
    late_minutes: int = Field(ge=0, le=44640)
    early_leave_minutes: int = Field(ge=0, le=44640)
    leave_days: float = Field(ge=0, le=31)
    note: str = Field(max_length=500)
    approved: bool


class ReviewInput(ReviewValues):
    revision: int = Field(ge=0)


class SavedReview(ReviewValues):
    id: int


class DeviceInput(PublicModel):
    label: str = Field(min_length=1, max_length=80)


class MonthlyTimesheetEmployee(PublicModel):
    eco_code: str | None = None
    review: SavedReview | None = None
    employee_id: str
    name: str
    work_units: float
    overtime_minutes: int
    open_overtime: int
    late_minutes: int
    early_leave_minutes: int
    leave_days: float | None


class MonthlyTimesheet(PublicModel):
    month: str
    employees: list[MonthlyTimesheetEmployee]


class TimesheetDay(PublicModel):
    overtime_minutes: int
    shift_start: str | None
    shift_end: str | None
    attendance_date: date
    arrived_at: datetime
    departed_at: datetime | None
    overtime_start: datetime | None = None
    overtime_end: datetime | None = None
    late_minutes: int | None
    early_leave_minutes: int | None
    work_units: float | None


class EmployeeTimesheet(PublicModel):
    month: str
    days: list[TimesheetDay]


class PersonalPunchRequest(PublicModel):
    request_id: UUID
    action: PunchAction


class BatchPunchItem(PublicModel):
    session_token: str
    request_id: UUID


class BatchPunchRequest(PublicModel):
    action: PunchAction
    items: list[BatchPunchItem]


class BatchPunchItemResult(PublicModel):
    employee_id: str | None
    name: str | None
    request_id: str
    status: Literal["confirmed", "skipped", "failed"]
    action: PunchAction | None = None
    replayed: bool = False
    attendance: EmployeeAttendance | None = None
    code: str | None = None
    detail: str | None = None


class BatchPunchResponse(PublicModel):
    action: PunchAction
    results: list[BatchPunchItemResult]
    succeeded_count: int
    skipped_count: int
    failed_count: int


class LogoutResponse(PublicModel):
    status: Literal["logged_out"]


class Session(PublicModel):
    monitoring: bool = False
    role: Literal["admin", "kiosk"]
    authentication_required: bool
    can_enroll_locally: bool
    can_sync_faces: bool = False


class QualityPolicy(PublicModel):
    version: Literal["face-quality-v2"]
    crop_size: Literal[128]
    min_sharpness: float
    min_brightness: float
    max_brightness: float
    min_face_pixels: int


class ImageQuality(PublicModel):
    brightness: float
    sharpness: float
    face_pixels: int
    policy_version: Literal["face-quality-v2"]


class EnrollmentValidation(PublicModel):
    valid: Literal[True]
    pose: Literal["front", "left", "right", "up", "down"]
    reference_checked: bool
    quality: ImageQuality | None
