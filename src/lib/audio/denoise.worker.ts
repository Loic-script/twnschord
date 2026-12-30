// Nettoyage du son (onglet Bruit), hors de la page : l'écran reste fluide pendant le calcul.
import { denoise, type DenoiseResult, type DenoiseSettings, type TimeRange } from "./denoise";

export interface DenoiseRequest {
  id: number;
  /** Copies des canaux, cédées au travailleur : il les nettoie en place puis les rend. */
  channels: Float32Array[];
  sampleRate: number;
  zones: TimeRange[];
  noiseSample: TimeRange | null;
  settings: DenoiseSettings;
}

export type DenoiseResponse =
  | { id: number; type: "progress"; fraction: number }
  | { id: number; type: "done"; channels: Float32Array[]; result: DenoiseResult }
  | { id: number; type: "error"; message: string };

interface WorkerScope {
  onmessage: ((event: MessageEvent<DenoiseRequest>) => void) | null;
  postMessage(message: DenoiseResponse, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { id, channels, sampleRate, zones, noiseSample, settings } = event.data;
  try {
    let last = 0;
    const result = denoise(channels, sampleRate, zones, noiseSample, settings, (fraction) => {
      // Un message par pour cent suffit à faire avancer la barre.
      if (fraction - last < 0.01 && fraction < 1) return;
      last = fraction;
      scope.postMessage({ id, type: "progress", fraction });
    });
    scope.postMessage(
      { id, type: "done", channels, result },
      channels.map((ch) => ch.buffer as ArrayBuffer),
    );
  } catch (err) {
    scope.postMessage({ id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
