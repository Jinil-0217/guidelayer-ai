from typing import Annotated

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import Settings, get_settings
from app.models import (
    AgentRespondRequest,
    AgentRespondResponse,
    PlannerStatusResponse,
)
from app.service import build_agent_response


startup_settings = get_settings()

SettingsDep = Annotated[Settings, Depends(get_settings)]

app = FastAPI(
    title="GuideLayer API",
    version="0.2.0",
    description=(
        "Backend API for the GuideLayer screen-aware support agent. "
        "The planner is product-agnostic and reasons only from the screen "
        "context submitted by the SDK."
    ),
    telemetry={
        "tracing": False,
        "metrics": False,
        "logs": False,
        "operation_spans": False,
        "auto_configure": False,
    },
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=startup_settings.origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def read_root() -> dict[str, str]:
    return {
        "service": "guidelayer-api",
        "status": "ok",
    }


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "healthy",
    }


@app.get("/agent/planner")
def planner_status(settings: SettingsDep) -> PlannerStatusResponse:
    return PlannerStatusResponse(
        llmConfigured=settings.llm_enabled,
        model=settings.llm_model or None,
        baseUrl=settings.llm_base_url or None,
        timeoutSeconds=settings.llm_timeout_seconds,
    )


@app.post("/agent/respond")
async def respond_to_agent_request(
    request: AgentRespondRequest,
    settings: SettingsDep,
) -> AgentRespondResponse:
    return await build_agent_response(request, settings)