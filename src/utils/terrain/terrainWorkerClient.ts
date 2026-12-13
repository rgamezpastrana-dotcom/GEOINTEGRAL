import type {
  SurfaceAnalysisResult,
  TopographicProfileResult,
} from '../../types/terrain';
import type {
  AnalyzeSurfaceRequest,
  ComputeProfileRequest,
  RenderGridRequest,
} from '../../workers/terrainAnalysis.worker';

type WorkerResponseMessage =
  | { type: 'renderGridResult'; jobId: string; width: number; height: number; rgba: Uint8ClampedArray }
  | { type: 'analyzeSurfaceResult'; jobId: string; result: SurfaceAnalysisResult }
  | { type: 'computeProfileResult'; jobId: string; result: TopographicProfileResult }
  | { type: 'progress'; jobId: string; progress: number }
  | { type: 'error'; jobId: string; message: string };

interface PendingJob<T> {
  resolve: (value: T) => void;
  reject: (err: Error) => void;
  onProgress?: (pct: number) => void;
}

class ManagedTerrainWorker {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingJob<unknown>>();
  private counter = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('../../workers/terrainAnalysis.worker.ts', import.meta.url),
        { type: 'module' }
      );
      this.worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
        const msg = event.data;
        const job = this.pending.get(msg.jobId);
        if (!job) return;

        if (msg.type === 'progress') {
          job.onProgress?.(msg.progress);
          return;
        }

        this.pending.delete(msg.jobId);
        if (msg.type === 'error') {
          job.reject(new Error(msg.message));
        } else if (msg.type === 'renderGridResult') {
          job.resolve({ width: msg.width, height: msg.height, rgba: msg.rgba });
        } else if (msg.type === 'analyzeSurfaceResult') {
          job.resolve(msg.result);
        } else if (msg.type === 'computeProfileResult') {
          job.resolve(msg.result);
        }
      };
      this.worker.onerror = (err) => {
        const error = new Error(err.message || 'Fallo inesperado en el Web Worker topográfico.');
        this.pending.forEach((job) => job.reject(error));
        this.pending.clear();
        this.reset();
      };
    }
    return this.worker;
  }

  reset() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  run<T>(
    payloadBuilder: (jobId: string) => { message: unknown; transfer?: Transferable[] },
    onProgress?: (pct: number) => void,
    signal?: AbortSignal,
    terminateOnAbort = false
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Operación cancelada por el usuario.', 'AbortError'));
    }

    const jobId = `terrain-job-${++this.counter}-${Date.now()}`;
    const worker = this.ensureWorker();
    const { message, transfer } = payloadBuilder(jobId);

    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(jobId);
        if (terminateOnAbort) {
          this.reset();
        }
        reject(new DOMException('Operación cancelada por el usuario.', 'AbortError'));
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this.pending.set(jobId, {
        resolve: (val) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(val as T);
        },
        reject: (err) => {
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        },
        onProgress,
      });

      if (transfer && transfer.length > 0) {
        worker.postMessage(message, transfer);
      } else {
        worker.postMessage(message);
      }
    });
  }
}

// Worker dedicado a renderizado rápido de teselas del mapa
const renderWorker = new ManagedTerrainWorker();
// Worker independiente para análisis pesados (cancelable inmediatamente sin bloquear el mapa)
const analysisWorker = new ManagedTerrainWorker();

export function renderGridInWorker(
  req: Omit<RenderGridRequest, 'type' | 'jobId'>,
  signal?: AbortSignal
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const expectedLen = (req.width + 2) * (req.height + 2);
  if (
    !Number.isInteger(req.width) ||
    !Number.isInteger(req.height) ||
    req.width < 1 ||
    req.height < 1 ||
    req.paddedElevations.buffer.byteLength === 0 ||
    req.paddedElevations.length !== expectedLen ||
    req.dxPerRowM.length !== req.height ||
    req.dyPerRowM.length !== req.height
  ) {
    return Promise.reject(
      new Error(
        `Matriz ráster inválida antes de renderizado (${req.width}×${req.height}, padded=${req.paddedElevations.length}, esperado=${expectedLen}).`
      )
    );
  }

  // Clonamos buffers transferibles para no invalidar cachés externas si se reutilizan
  const paddedCopy = new Float32Array(req.paddedElevations);
  const dxCopy = new Float32Array(req.dxPerRowM);
  const dyCopy = new Float32Array(req.dyPerRowM);

  return renderWorker.run(
    (jobId) => ({
      message: {
        ...req,
        type: 'renderGrid',
        jobId,
        paddedElevations: paddedCopy,
        dxPerRowM: dxCopy,
        dyPerRowM: dyCopy,
      } satisfies RenderGridRequest,
      transfer: [paddedCopy.buffer, dxCopy.buffer, dyCopy.buffer],
    }),
    undefined,
    signal,
    false
  );
}

export function analyzeSurfaceInWorker(
  req: Omit<AnalyzeSurfaceRequest, 'type' | 'jobId'>,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<SurfaceAnalysisResult> {
  const expectedLen = (req.width + 2) * (req.height + 2);
  if (
    !Number.isInteger(req.width) ||
    !Number.isInteger(req.height) ||
    req.width < 1 ||
    req.height < 1 ||
    req.paddedElevations.buffer.byteLength === 0 ||
    req.paddedElevations.length !== expectedLen ||
    req.dxPerRowM.length !== req.height ||
    req.dyPerRowM.length !== req.height
  ) {
    return Promise.reject(
      new Error(
        `Matriz ráster inválida para análisis de superficie (${req.width}×${req.height}, padded=${req.paddedElevations.length}, esperado=${expectedLen}).`
      )
    );
  }

  const paddedCopy = new Float32Array(req.paddedElevations);
  const dxCopy = new Float32Array(req.dxPerRowM);
  const dyCopy = new Float32Array(req.dyPerRowM);

  return analysisWorker.run(
    (jobId) => ({
      message: {
        ...req,
        type: 'analyzeSurface',
        jobId,
        paddedElevations: paddedCopy,
        dxPerRowM: dxCopy,
        dyPerRowM: dyCopy,
      } satisfies AnalyzeSurfaceRequest,
      transfer: [paddedCopy.buffer, dxCopy.buffer, dyCopy.buffer],
    }),
    onProgress,
    signal,
    true
  );
}

export function computeProfileInWorker(
  req: Omit<ComputeProfileRequest, 'type' | 'jobId'>,
  signal?: AbortSignal
): Promise<TopographicProfileResult> {
  if (
    req.sampleElevations.buffer.byteLength === 0 ||
    req.sampleCoords.length < 2 ||
    req.sampleElevations.length !== req.sampleCoords.length
  ) {
    return Promise.reject(
      new Error(
        `Muestras de perfil inválidas (coordenadas=${req.sampleCoords.length}, elevaciones=${req.sampleElevations.length}).`
      )
    );
  }

  const elevCopy = new Float32Array(req.sampleElevations);

  return analysisWorker.run(
    (jobId) => ({
      message: {
        ...req,
        type: 'computeProfile',
        jobId,
        sampleElevations: elevCopy,
      } satisfies ComputeProfileRequest,
      transfer: [elevCopy.buffer],
    }),
    undefined,
    signal,
    true
  );
}
