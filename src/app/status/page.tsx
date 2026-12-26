"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type HealthResponse = {
  status: "ok" | string;
  service: string;
  databaseConfigured: boolean;
};

export default function StatusPage() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const checkHealth = useCallback(async () => {
    setLoading(true);
    setError(false);

    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as HealthResponse;
      setHealth(data);
    } catch {
      setHealth(null);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadInitialHealth() {
      try {
        const response = await fetch("/api/health", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const data = (await response.json()) as HealthResponse;
        if (!cancelled) {
          setHealth(data);
        }
      } catch {
        if (!cancelled) {
          setHealth(null);
          setError(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadInitialHealth();

    return () => {
      cancelled = true;
    };
  }, []);

  const operational = !loading && !error && health?.status === "ok";

  return (
    <main className="min-h-screen px-6 py-5">
      <nav className="mx-auto flex max-w-5xl items-center justify-between">
        <Link href="/" className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-xl bg-[#18382b] text-lg font-bold text-white">
            R
          </div>
          <span className="text-lg font-semibold tracking-tight">RestauVoice</span>
        </Link>
      </nav>

      <section className="mx-auto grid min-h-[calc(100vh-120px)] max-w-5xl place-items-center">
        <div className="w-full max-w-2xl">
          <div className="mb-5 text-center">
            <p className="text-sm font-medium uppercase tracking-[0.18em] text-[#7a8178]">
              Surveillance
            </p>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight text-[#172019]">
              Statut du système
            </h1>
          </div>

          <div className="rounded-[2rem] border border-[#dde2da] bg-white p-5 shadow-[0_24px_80px_rgba(36,56,43,0.12)] sm:p-8">
            {loading ? (
              <div
                className="flex min-h-72 flex-col items-center justify-center"
                role="status"
                aria-live="polite"
              >
                <div className="size-10 animate-spin rounded-full border-4 border-[#dce5dd] border-t-[#18382b]" />
                <p className="mt-5 font-medium text-[#667066]">Vérification en cours…</p>
              </div>
            ) : (
              <>
                <div
                  className={`flex items-center justify-between rounded-2xl px-5 py-4 ${
                    operational
                      ? "border border-[#cfe6d5] bg-[#edf7ef]"
                      : "border border-[#eccdc9] bg-[#fff2ef]"
                  }`}
                >
                  <div>
                    <p className="text-sm text-[#667066]">État du service</p>
                    <p
                      className={`mt-1 text-xl font-semibold ${
                        operational ? "text-[#2d6a42]" : "text-[#a33c31]"
                      }`}
                    >
                      {operational ? "Système opérationnel" : "Système indisponible"}
                    </p>
                  </div>
                  <span
                    className={`size-4 rounded-full ${
                      operational ? "bg-[#42a965] shadow-[0_0_0_6px_rgba(66,169,101,0.12)]" : "bg-[#c85a4e]"
                    }`}
                    aria-hidden="true"
                  />
                </div>

                <div className="mt-5 divide-y divide-[#edf0ea] rounded-2xl border border-[#e7eae4]">
                  <div className="flex items-center justify-between px-5 py-5">
                    <div>
                      <p className="text-sm text-[#7a8178]">Service</p>
                      <p className="mt-1 font-semibold">{health?.service ?? "RestauVoice"}</p>
                    </div>
                    <span className="rounded-full bg-[#f1f3ef] px-3 py-1 text-xs font-medium text-[#667066]">
                      API
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-5 py-5">
                    <div>
                      <p className="text-sm text-[#7a8178]">Base de données</p>
                      <p className="mt-1 font-semibold">
                        {health?.databaseConfigured ? "Connectée" : "Non configurée"}
                      </p>
                    </div>
                    <span
                      className={`size-3 rounded-full ${
                        health?.databaseConfigured ? "bg-[#42a965]" : "bg-[#c85a4e]"
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                </div>

                {error && (
                  <p className="mt-4 text-sm text-[#a33c31]" role="alert">
                    Impossible de joindre le serveur. Réessayez dans un instant.
                  </p>
                )}
              </>
            )}

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void checkHealth()}
                disabled={loading}
                className="rounded-xl bg-[#18382b] px-5 py-3 font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                Relancer la vérification
              </button>
              <Link
                href="/"
                className="rounded-xl border border-[#d8ddd5] bg-white px-5 py-3 font-medium"
              >
                Revenir à l’accueil
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
