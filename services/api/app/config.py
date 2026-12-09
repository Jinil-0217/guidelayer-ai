from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration for the GuideLayer API."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_prefix="GUIDELAYER_",
        extra="ignore",
    )

    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    llm_timeout_seconds: float = 15.0
    llm_temperature: float = 0.1
    llm_max_output_tokens: int = 700

    allowed_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    max_elements_sent_to_model: int = 40
    max_element_text_length: int = 160
    max_message_length: int = 700
    max_action_params: int = 8

    @property
    def llm_enabled(self) -> bool:
        return bool(
            self.llm_base_url.strip()
            and self.llm_model.strip()
        )

    @property
    def origin_list(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.allowed_origins.split(",")
            if origin.strip()
        ]


@lru_cache
def get_settings() -> Settings:
    return Settings()