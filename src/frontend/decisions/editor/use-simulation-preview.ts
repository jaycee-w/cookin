'use client';

import { useEffect, useRef, useState } from 'react';
import type { DecisionInput } from '@/shared/decision-schema';
import { ENGINE_VERSION, simulate, type Simulation } from '@/shared/simulation';

export type ForecastPreview = {
  draft: DecisionInput; input: DecisionInput; result: Simulation;
  seed: number; engineVersion: string; requestId: string;
};

/**
 * The unsaved preview. The simulation runs in the browser; "Save simulation"
 * later asks the server to recompute exactly this input, seed and engine.
 * A preview is current only while the draft object is unchanged.
 */
export function useSimulationPreview({ input, initialSeed, autoPrepare }: {
  input: DecisionInput;
  /** Seed of the saved run a review starts from, so the new preview is comparable. */
  initialSeed: number | null;
  /** Prepare (but do not show) a preview whenever the checked draft is ready. */
  autoPrepare: boolean;
}) {
  const previewSeed = useRef<number | null>(initialSeed);
  const [forecast, setForecast] = useState<ForecastPreview>();
  const [previewedDraft, setPreviewedDraft] = useState<DecisionInput>();
  const forecastCurrent = forecast?.draft === input && forecast.engineVersion === ENGINE_VERSION;
  const previewed = forecastCurrent && previewedDraft === input;

  useEffect(() => {
    if (!autoPrepare || forecastCurrent) return;
    const seed = previewSeed.current ??= crypto.getRandomValues(new Uint32Array(1))[0];
    setForecast({ draft: input, input, seed, engineVersion: ENGINE_VERSION, requestId: crypto.randomUUID(), result: simulate(input, seed) });
    setPreviewedDraft(undefined);
  }, [autoPrepare, forecastCurrent, input]);

  /** Shows the preview for `candidate` (the validated draft), reusing a current one so its request ID stays stable. */
  function showPreview(candidate: DecisionInput) {
    const seed = previewSeed.current ??= crypto.getRandomValues(new Uint32Array(1))[0];
    const next = { draft: input, input: candidate, seed, engineVersion: ENGINE_VERSION, requestId: crypto.randomUUID(), result: simulate(candidate, seed) };
    setForecast(previous => previous?.draft === input && previous.engineVersion === ENGINE_VERSION ? previous : next);
    setPreviewedDraft(input);
  }

  function clear() {
    setForecast(undefined);
    setPreviewedDraft(undefined);
  }

  return { forecast, forecastCurrent, previewed, previewSeed, showPreview, clear };
}
