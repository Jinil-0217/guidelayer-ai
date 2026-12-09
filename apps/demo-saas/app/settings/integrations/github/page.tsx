"use client";

import { useState } from "react";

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

  const visibleRepositories =
    status === "connected" ? repositories : repositories.slice(0, 1);

  function reconnectGitHub() {
    setStatus("reconnecting");

    window.setTimeout(() => {
      setStatus("connected");
    }, 900);
  }

  function resetDemo() {
    setStatus("limited");
  }

  const statusLabel =
    status === "connected"
      ? "Connected"
      : status === "reconnecting"
        ? "Reconnecting"
        : "Needs attention";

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
            <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4 lg:px-8">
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

          <div className="mx-auto max-w-5xl px-5 py-8 lg:px-8">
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
                    type="button"
                    onClick={resetDemo}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50"
                  >
                    Reset demo
                  </button>
                ) : (
                  <button
                    data-guidelayer-id="github-reconnect-button"
                    data-guidelayer-action="reconnect_github"
                    type="button"
                    onClick={reconnectGitHub}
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
    </div>
  );
}