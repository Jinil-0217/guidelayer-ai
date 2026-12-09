import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.models import AgentPlan, AgentRespondRequest
from app.planners.base import PlannerError
from app.planners.llm import LLMPlanner, parse_plan
from app.planners.validation import validate_plan
from main import app


OFFLINE_SETTINGS = Settings(
    _env_file=None,
    llm_base_url="",
    llm_api_key="",
    llm_model="",
)

FAKE_LLM_SETTINGS = Settings(
    _env_file=None,
    llm_base_url="https://llm.invalid/v1",
    llm_api_key="test-key",
    llm_model="test-model",
    llm_timeout_seconds=1,
)

client = TestClient(app)


@pytest.fixture(autouse=True)
def use_offline_settings():
    app.dependency_overrides[get_settings] = lambda: OFFLINE_SETTINGS
    yield
    app.dependency_overrides.clear()


def build_context() -> dict:
    return {
        "route": "/workspace/storage",
        "title": "Storage settings",
        "app": {"storage": {"usedGb": 98, "limitGb": 100}},
        "actions": [
            {
                "name": "purge_cache",
                "description": "Delete temporary files to free storage space.",
                "risk": "act",
            },
            {
                "name": "open_upgrade_plan",
                "description": "Open the plan upgrade panel.",
                "risk": "guide",
            },
            {
                "name": "delete_workspace",
                "description": "Permanently delete this workspace.",
                "risk": "sensitive",
            },
        ],
        "elements": [
            {
                "id": "storage-full-warning",
                "role": "alert",
                "name": "Storage almost full",
                "text": "You have used 98 GB of your 100 GB limit.",
                "state": "storage_limit_warning",
                "tagName": "section",
                "disabled": False,
                "visible": True,
                "rect": {"x": 0, "y": 0, "width": 600, "height": 90},
            },
            {
                "id": "purge-cache-button",
                "role": "button",
                "name": "Purge cache",
                "text": "Purge cache",
                "action": "purge_cache",
                "tagName": "button",
                "disabled": False,
                "visible": True,
                "rect": {"x": 0, "y": 120, "width": 160, "height": 40},
            },
            {
                "id": "hidden-danger-button",
                "role": "button",
                "name": "Delete workspace",
                "text": "Delete workspace",
                "action": "delete_workspace",
                "tagName": "button",
                "disabled": False,
                "visible": False,
                "rect": {"x": 0, "y": 0, "width": 0, "height": 0},
            },
        ],
    }


def post(question: str) -> dict:
    response = client.post(
        "/agent/respond",
        json={"question": question, "screenContext": build_context()},
    )

    assert response.status_code == 200

    return response.json()


def build_request(question: str) -> AgentRespondRequest:
    return AgentRespondRequest.model_validate(
        {"question": question, "screenContext": build_context()}
    )


def test_health_route_works() -> None:
    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "healthy"}


def test_planner_status_uses_injected_settings() -> None:
    response = client.get("/agent/planner")

    assert response.status_code == 200
    assert response.json()["llmConfigured"] is False


def test_explains_problem_on_unknown_product() -> None:
    data = post("Why is something wrong with my storage?")

    assert data["plannerSource"] == "heuristic"
    assert data["intent"] == "explain_issue"
    assert data["highlightElementId"] == "storage-full-warning"
    assert "98" in data["message"]


def test_show_request_highlights_a_real_element() -> None:
    data = post("Show me where to fix the storage problem")

    assert data["intent"] == "show_fix"
    assert data["highlightElementId"] in {
        "storage-full-warning",
        "purge-cache-button",
    }


def test_act_action_requires_confirmation() -> None:
    data = post("Fix it for me by purging the cache")

    assert data["requestedAction"] == "purge_cache"
    assert data["requiresConfirmation"] is True
    assert data["confirmationPrompt"]


def test_fallback_lists_real_capabilities() -> None:
    data = post("tell me a joke")

    assert data["intent"] == "fallback"
    assert "purge_cache" in data["message"]


def test_invented_action_is_removed() -> None:
    plan = AgentPlan(
        message="Running it now.",
        intent="request_action",
        requestedAction="wipe_everything",
    )

    result = validate_plan(
        plan,
        build_request("clean up"),
        source="llm",
        settings=OFFLINE_SETTINGS,
    )

    assert result.requestedAction is None
    assert any("not registered" in note for note in result.adjustments)


def test_sensitive_action_is_blocked() -> None:
    plan = AgentPlan(
        message="Deleting now.",
        intent="request_action",
        requestedAction="delete_workspace",
    )

    result = validate_plan(
        plan,
        build_request("delete the workspace"),
        source="llm",
        settings=OFFLINE_SETTINGS,
    )

    assert result.requestedAction is None
    assert result.blockedAction == "delete_workspace"


def test_invisible_highlight_is_removed() -> None:
    plan = AgentPlan(
        message="Here it is.",
        intent="show_fix",
        highlightElementId="hidden-danger-button",
    )

    result = validate_plan(
        plan,
        build_request("show me"),
        source="llm",
        settings=OFFLINE_SETTINGS,
    )

    assert result.highlightElementId is None


def test_llm_failure_falls_back_to_heuristic(monkeypatch) -> None:
    async def failing_plan(self, request):
        raise PlannerError("LLM returned 503: simulated outage")

    monkeypatch.setattr(LLMPlanner, "plan", failing_plan)
    app.dependency_overrides[get_settings] = lambda: FAKE_LLM_SETTINGS

    data = post("Why is something wrong with my storage?")

    assert data["plannerSource"] == "heuristic"
    assert "503" in data["fallbackReason"]
    assert data["highlightElementId"] == "storage-full-warning"


def test_llm_plan_is_still_validated(monkeypatch) -> None:
    async def hallucinating_plan(self, request):
        return AgentPlan(
            message="Purging the cache will free space.",
            intent="request_action",
            highlightElementId="made-up-button",
            requestedAction="purge_cache",
            confidence=0.9,
        )

    monkeypatch.setattr(LLMPlanner, "plan", hallucinating_plan)
    app.dependency_overrides[get_settings] = lambda: FAKE_LLM_SETTINGS

    data = post("free up some space")

    assert data["plannerSource"] == "llm"
    assert data["highlightElementId"] is None
    assert data["requestedAction"] == "purge_cache"
    assert data["requiresConfirmation"] is True
    assert any("not on the screen" in note for note in data["adjustments"])


def test_invalid_model_json_is_rejected() -> None:
    body = {"choices": [{"message": {"content": "Sure! Here is your answer"}}]}

    with pytest.raises(PlannerError):
        parse_plan(body)


def test_fenced_model_json_is_accepted() -> None:
    content = '```json\n{"message": "Hi", "intent": "fallback"}\n```'
    body = {"choices": [{"message": {"content": content}}]}

    plan = parse_plan(body)

    assert plan.message == "Hi"