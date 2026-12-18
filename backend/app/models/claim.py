import enum
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum as SAEnum, Float, ForeignKey, Integer, String, false, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class ClaimStatus(str, enum.Enum):
    pending = "pending"
    assigned = "assigned"
    picked_up = "picked_up"
    delivered = "delivered"
    cancelled = "cancelled"


class Claim(Base):
    __tablename__ = "claims"

    id: Mapped[int] = mapped_column(primary_key=True, index=True)
    donation_id: Mapped[int] = mapped_column(
        ForeignKey("donations.id"), nullable=False
    )
    ngo_id: Mapped[int] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    volunteer_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id"), nullable=True
    )
    status: Mapped[ClaimStatus] = mapped_column(
        SAEnum(ClaimStatus), default=ClaimStatus.pending
    )
    needs_volunteer: Mapped[bool] = mapped_column(
        Boolean, default=False
    )
    volunteer_lat: Mapped[float | None] = mapped_column(
        Float, nullable=True
    )
    volunteer_lng: Mapped[float | None] = mapped_column(
        Float, nullable=True
    )
    volunteer_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime, nullable=True
    )
    delivery_photo: Mapped[str | None] = mapped_column(
        String, nullable=True
    )
    handoff_pin: Mapped[str | None] = mapped_column(
        String(4), nullable=True
    )
    pin_verified: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false()
    )
    claimed_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now()
    )

    # Relationships
    donation: Mapped["Donation"] = relationship(  # type: ignore[name-defined]  # noqa: F821
        "Donation", lazy="selectin"
    )
    ngo: Mapped["User"] = relationship(  # type: ignore[name-defined]  # noqa: F821
        "User", foreign_keys=[ngo_id], lazy="selectin"
    )
    volunteer: Mapped["User | None"] = relationship(  # type: ignore[name-defined]  # noqa: F821
        "User", foreign_keys=[volunteer_id], lazy="selectin"
    )
