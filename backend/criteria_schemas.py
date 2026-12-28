
from pydantic import BaseModel, ConfigDict, Field
from datetime import datetime
from typing import Literal


class ScreeningCriteriaCreate(BaseModel):
    job_title: str

    must_have_skills: list[str] = Field(default_factory=list)

    nice_to_have_skills: list[str] = Field(default_factory=list)

    deal_breakers: list[str] = Field(default_factory=list)

    minimum_experience_value: int = Field(default=0, ge=0)

    minimum_experience_unit: Literal[
        "days",
        "weeks",
        "months",
        "years"
    ] = "years"

    education_requirements: str | None = None


class ScreeningCriteriaResponse(BaseModel):
    id: int
    job_title: str
    must_have_skills: list[str]
    nice_to_have_skills: list[str]
    deal_breakers: list[str]
    minimum_experience_days: int
    education_requirements: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
