"use client";

import GuideLayerAssistant from "@/app/components/guidelayer-assistant";
import {
  GuideLayer,
  type GuideLayerActionResult,
  type GuideLayerScreenContext,
} from "@guidelayer/sdk";
import { useCallback, useEffect, useMemo, useState } from "react";

type ConnectionStatus = "limited" | "reconnecting" | "connected";

const repositories = [
  {
    name: "guidelayer-ai",
    description: "Screen-aware voice support agent",
  },
  {
    name: "bughunter-qa",
    description: "Autonomous browser QA agent",
  },
  {
    name: "customer-dashboard",
    description: "Production customer dashboard",
  },
];

export default function GitHubIntegrationPage() {
  const [status, setStatus] = useState<ConnectionStatus>("limited");
  const [isAssistantOpen, setIsAssistantOpen] = useState(true);
  const [lastGuideLayerResult, setLastGuideLayerResult] =
    useState<GuideLayerActionResult | null>(null);
  const [screenContext, setScreenContext] =
    useState<GuideLayerScreenContext | null>(null);

  const visibleRepositories =
    status === "connected" ? repositories : repositories.slice(0, 1);

  const primaryTargetId =
    status === "connected" ? "reset-github-demo" : "github-reconnect-button";

  const containerClassName = isAssistantOpen
    ? "mx-auto max-w-5xl px-5 py-8 transition-[padding] duration-200 lg:px-8 lg:pr-[27rem]"
    : "mx-auto max-w-5xl px-5 py-8 transition-[padding] duration-200 lg:px-8";

  const headerClassName = isAssistantOpen
    ? "mx-auto flex max-w-5xl items-center justify-between px-5 py-4 transition-[padding] duration-200 lg:px-8 lg:pr-[27rem]"
    : "mx-auto flex max-w-5xl items-center justify-between px-5 py-4 transition-[padding] duration-200 lg:px-8";

  const reconnectGitHub = useCallback(() => {
    setStatus("reconnecting");

    window.setTimeout(() => {
      setStatus("connected");
    }, 900);
  }, []);

  const resetDemo = useCallback(() => {
    setStatus("limited");
  }, []);

  const refreshScreenContext = useCallback(() => {
    setScreenContext(GuideLayer.collectScreenContext());
  }, []);

  const handleAssistantStateChanged = useCallback(() => {
    window.setTimeout(() => {
      refreshScreenContext();
    }, 100);
  }, [refreshScreenContext]);

  const handleAssistantOpenChange = useCallback(
    (open: boolean) => {
      setIsAssistantOpen(open);

      window.setTimeout(() => {
        refreshScreenContext();
      }, 250);
    },
    [refreshScreenContext],
  );

  useEffect(() => {
    GuideLayer.init({
      workspaceId: "demo-saas",
      user: {
        id: "demo-user-jinil",
        plan: "starter",
      },
      getContext: () => ({
        route: window.location.pathname,
        github: {
          status,
          account: "Jinil-0217",
          availableRepositories: visibleRepositories.length,
          expectedRepositories: repositories.length,
          accessProblem:
            status === "connected"
              ? null
              : "GitHub App installed for selected repositories only",
        },
      }),
      actions: {
        reconnect_github: {
          description:
            "Reopen the GitHub connection flow so the user can grant access to all repositories.",
          risk: "act",
          run: () => {
            reconnectGitHub();

            return {
              status: "started",
              nextState: "connected",
            };
          },
        },
        reset_github_demo: {
          description:
            "Reset the GitHub integration demo to the limited-access state.",
          risk: "guide",
          run: () => {
            resetDemo();

            return {
              status: "reset",
              nextState: "limited",
            };
          },
        },
      },
    });

    const timeoutId = window.setTimeout(() => {
      refreshScreenContext();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
      GuideLayer.unregisterAction("reconnect_github");
      GuideLayer.unregisterAction("reset_github_demo");
    };
  }, [
    reconnectGitHub,
    refreshScreenContext,
    resetDemo,
    status,
    visibleRepositories.length,
  ]);

  const statusLabel =
    status === "connected"
      ? "Connected"
      : status === "reconnecting"
        ? "Reconnecting"
        : "Needs attention";

  const visibleElements = useMemo(() => {
    return screenContext?.elements.filter((element) => element.visible) ?? [];
  }, [screenContext]);

  async function runReconnectAction() {
    const initialResult = await GuideLayer.runAction("reconnect_github");

    if (!initialResult.needsConfirmation) {
      setLastGuideLayerResult(initialResult);
      window.setTimeout(refreshScreenContext, 100);
      return;
    }

    const confirmed = window.confirm(
      "GuideLayer wants to reconnect GitHub so all repositories can appear. Continue?",
    );

    if (!confirmed) {
      setLastGuideLayerResult({
        ok: false,
        action: "reconnect_github",
        reason: "User cancelled the action.",
      });
      return;
    }

    const confirmedResult = await GuideLayer.runAction(
      "reconnect_github",
      {},
      {
        confirmed: true,
      },
    );

    setLastGuideLayerResult(confirmedResult);
    window.setTimeout(refreshScreenContext, 1_000);
  }

  async function runResetAction() {
    const result = await GuideLayer.runAction("reset_github_demo");

    setLastGuideLayerResult(result);
    window.setTimeout(refreshScreenContext, 100);
  }

  function runHighlightPrimaryTarget() {
    const result = GuideLayer.highlightElement(primaryTargetId, {
      label:
        status === "connected"
          ? "Reset demo action target"
          : "Reconnect GitHub action target",
      durationMs: 4_000,
    });

    setLastGuideLayerResult(result);
  }

  function runClearHighlight() {
    const result = GuideLayer.clearHighlight();

    setLastGuideLayerResult(result);
  }

  function getActionResultMessage() {
    if (!lastGuideLayerResult) {
      return "No action run yet";
    }

    if (lastGuideLayerResult.ok) {
      return `${lastGuideLayerResult.action ?? "Action"} completed`;
    }

    return (
      lastGuideLayerResult.reason ??
      lastGuideLayerResult.message ??
      "The action did not complete."
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <div className="grid min-h-screen md:grid-cols-[240px_1fr]">
        <aside className="hidden border-r border-slate-200 bg-slate-950 text-white md:flex md:flex-col">
          <div className="border-b border-white/10 px-6 py-5">
            <p className="text-lg font-semibold">GuideLayer Demo</p>
            <p className="mt-1 text-xs text-slate-400">Developer platform</p>
          </div>

          <nav className="space-y-1 p-3 text-sm">
            <a
              className="block rounded-lg px-3 py-2 text-slate-400 hover:bg-white/5 hover:text-white"
              href="#"
            >
              Overview
            </a>

            <a
              className="block rounded-lg px-3 py-2 text-slate-400 hover:bg-white/5 hover:text-white"
              href="#"
            >
              Deployments
            </a>

            <a
              className="block rounded-lg px-3 py-2 text-slate-400 hover:bg-white/5 hover:text-white"
              href="#"
            >
              API keys
            </a>

            <p className="px-3 pb-1 pt-6 text-xs font-medium uppercase tracking-wider text-slate-500">
              Settings
            </p>

            <a
              className="block rounded-lg bg-white/10 px-3 py-2 font-medium text-white"
              href="/settings/integrations/github"
              aria-current="page"
            >
              Integrations
            </a>

            <a
              className="block rounded-lg px-3 py-2 text-slate-400 hover:bg-white/5 hover:text-white"
              href="#"
            >
              Team access
            </a>

            <a
              className="block rounded-lg px-3 py-2 text-slate-400 hover:bg-white/5 hover:text-white"
              href="#"
            >
              Billing
            </a>
          </nav>
        </aside>

        <main>
          <header className="border-b border-slate-200 bg-white">
            <div className={headerClassName}>
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Settings / Integrations
                </p>

                <p className="mt-1 font-semibold">GitHub</p>
              </div>

              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">
                J
              </div>
            </div>
          </header>

          <div className={containerClassName}>
            <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  GitHub integration
                </h1>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                  Connect repositories to create deployments and receive
                  automatic status updates.
                </p>
              </div>

              <span
                className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ${
                  status === "connected"
                    ? "bg-emerald-100 text-emerald-700"
                    : status === "reconnecting"
                      ? "bg-blue-100 text-blue-700"
                      : "bg-amber-100 text-amber-800"
                }`}
              >
                {statusLabel}
              </span>
            </div>

            {status !== "connected" ? (
              <section
                data-guidelayer-id="github-access-warning"
                data-guidelayer-state="github_access_limited"
                role="alert"
                className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-5"
              >
                <div className="flex gap-4">
                  <div
                    aria-hidden="true"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 font-bold text-amber-800"
                  >
                    !
                  </div>

                  <div>
                    <h2 className="font-semibold text-amber-950">
                      Repository access is limited
                    </h2>

                    <p className="mt-1 max-w-2xl text-sm leading-6 text-amber-900/80">
                      The GitHub App was installed for selected repositories
                      only. Repositories outside that selection cannot appear
                      here.
                    </p>
                  </div>
                </div>
              </section>
            ) : (
              <section
                data-guidelayer-id="github-access-restored"
                role="status"
                className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5"
              >
                <h2 className="font-semibold text-emerald-950">
                  Repository access restored
                </h2>

                <p className="mt-1 text-sm text-emerald-800">
                  All repositories granted to the GitHub App are now available.
                </p>
              </section>
            )}

            <section className="mb-6 rounded-xl border border-violet-200 bg-violet-50 p-5">
              <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                <div>
                  <h2 className="font-semibold text-violet-950">
                    GuideLayer SDK context
                  </h2>

                  <p className="mt-1 text-sm text-violet-900/80">
                    The SDK is collecting compact screen context and can
                    highlight registered UI targets.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={refreshScreenContext}
                    className="rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100"
                  >
                    Collect context
                  </button>

                  <button
                    type="button"
                    onClick={runHighlightPrimaryTarget}
                    className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700"
                  >
                    Highlight primary action
                  </button>

                  <button
                    type="button"
                    onClick={runClearHighlight}
                    className="rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100"
                  >
                    Clear highlight
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-lg border border-violet-100 bg-white p-3">
                  <p className="font-medium text-slate-900">
                    Registered actions
                  </p>

                  <p className="mt-1 text-slate-600">
                    {screenContext?.actions.length ?? 0}
                  </p>
                </div>

                <div className="rounded-lg border border-violet-100 bg-white p-3">
                  <p className="font-medium text-slate-900">Tracked elements</p>

                  <p className="mt-1 text-slate-600">
                    {visibleElements.length}
                  </p>
                </div>

                <div className="rounded-lg border border-violet-100 bg-white p-3">
                  <p className="font-medium text-slate-900">Current route</p>

                  <p className="mt-1 truncate text-slate-600">
                    {screenContext?.route ?? "Not collected yet"}
                  </p>
                </div>

                <div className="rounded-lg border border-violet-100 bg-white p-3">
                  <p className="font-medium text-slate-900">
                    Last action result
                  </p>

                  <p className="mt-1 text-slate-600">
                    {getActionResultMessage()}
                  </p>
                </div>
              </div>

              <div className="mt-4 overflow-hidden rounded-lg border border-violet-100 bg-white">
                <div className="border-b border-violet-100 px-3 py-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
                    Visible tracked elements
                  </p>
                </div>

                <div className="max-h-44 divide-y divide-slate-100 overflow-auto">
                  {visibleElements.length > 0 ? (
                    visibleElements.map((element) => (
                      <div
                        key={element.id}
                        className="grid gap-2 px-3 py-2 text-xs sm:grid-cols-[1.2fr_0.8fr_1.5fr]"
                      >
                        <p className="font-mono text-slate-800">{element.id}</p>

                        <p className="text-slate-500">
                          {element.role}
                          {element.action ? ` · ${element.action}` : ""}
                        </p>

                        <p className="truncate text-slate-600">
                          {element.name || element.text || "No label"}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="px-3 py-3 text-xs text-slate-500">
                      Click Collect context to inspect tracked elements.
                    </p>
                  )}
                </div>
              </div>
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-col justify-between gap-4 border-b border-slate-200 p-5 sm:flex-row sm:items-center">
                <div>
                  <h2 className="font-semibold">Connected account</h2>

                  <p className="mt-1 text-sm text-slate-500">
                    GitHub account: Jinil-0217
                  </p>
                </div>

                {status === "connected" ? (
                  <button
                    data-guidelayer-id="reset-github-demo"
                    data-guidelayer-action="reset_github_demo"
                    type="button"
                    onClick={() => {
                      void runResetAction();
                    }}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50"
                  >
                    Reset demo
                  </button>
                ) : (
                  <button
                    data-guidelayer-id="github-reconnect-button"
                    data-guidelayer-action="reconnect_github"
                    type="button"
                    onClick={() => {
                      void runReconnectAction();
                    }}
                    disabled={status === "reconnecting"}
                    className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-violet-700 disabled:cursor-wait disabled:bg-violet-400"
                  >
                    {status === "reconnecting"
                      ? "Reconnecting..."
                      : "Reconnect GitHub"}
                  </button>
                )}
              </div>

              <div className="grid gap-px bg-slate-200 sm:grid-cols-3">
                <div className="bg-white p-5">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Available
                  </p>

                  <p className="mt-2 text-2xl font-semibold">
                    {visibleRepositories.length}
                  </p>
                </div>

                <div className="bg-white p-5">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Expected
                  </p>

                  <p className="mt-2 text-2xl font-semibold">
                    {repositories.length}
                  </p>
                </div>

                <div className="bg-white p-5">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                    Last sync
                  </p>

                  <p className="mt-2 text-2xl font-semibold">Just now</p>
                </div>
              </div>

              <div className="p-5">
                <div className="mb-4">
                  <h2 className="font-semibold">Available repositories</h2>

                  <p className="mt-1 text-sm text-slate-500">
                    Repositories GuideLayer Demo can currently access.
                  </p>
                </div>

                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {visibleRepositories.map((repository) => (
                    <div
                      key={repository.name}
                      data-guidelayer-id={`repository-${repository.name}`}
                      className="flex items-center justify-between gap-4 p-4"
                    >
                      <div>
                        <p className="text-sm font-semibold">
                          {repository.name}
                        </p>

                        <p className="mt-1 text-xs text-slate-500">
                          {repository.description}
                        </p>
                      </div>

                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                        Synced
                      </span>
                    </div>
                  ))}
                </div>

                {status !== "connected" && (
                  <p className="mt-4 text-sm text-slate-500">
                    Two expected repositories are missing because the
                    installation has limited access.
                  </p>
                )}
              </div>
            </section>
          </div>
        </main>
      </div>

      <GuideLayerAssistant
        status={status}
        isOpen={isAssistantOpen}
        onOpenChange={handleAssistantOpenChange}
        onStateChanged={handleAssistantStateChanged}
      />
    </div>
  );
}