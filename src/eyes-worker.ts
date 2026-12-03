// Runs the face and hand trackers off the page's main thread, so a look at the camera
// never holds up a frame of animation. It is handed camera frames and sends back numbers.
import { FaceLandmarker, GestureRecognizer } from '@mediapipe/tasks-vision';

export interface FrameResult {
  type: 'result';
  face?: { x: number; y: number; smile: number; jaw: number; pose?: number[] };
  /**
   * Present only on frames where hands were looked for. Each hand: 21 joints as [x, y], the index
   * finger's 3D direction, and the sign MediaPipe's classifier reads in it ("Thumb_Up", "None", ...).
   */
  hands?: { marks: [number, number][]; finger?: [number, number, number]; sign: string; sure: number }[];
  aspect: number;
}

const port = self as unknown as { postMessage(message: unknown): void; onmessage: ((ev: MessageEvent) => void) | null };
let face: FaceLandmarker | undefined;
let hands: GestureRecognizer | undefined;
let stamp = 0;

async function init(cpuOnly: boolean): Promise<string> {
  // MediaPipe would load its runtime script with import(), which a worker cannot do for a
  // plain script. So the script is fetched and run here; with no loader path given,
  // MediaPipe uses the factory it finds already defined.
  const loader = await fetch('/vision/wasm/vision_wasm_internal.js');
  if (!loader.ok) throw new Error('The tracking runtime is missing. Run: node scripts/copy-vision.mjs');
  (0, eval)(`${await loader.text()}
;self.ModuleFactory = ModuleFactory;`);
  // MediaPipe clears the factory each time it makes a tracker, so it is put back before each one.
  const scope = self as unknown as { ModuleFactory: unknown };
  const factory = scope.ModuleFactory;
  const files = { wasmLoaderPath: '', wasmBinaryPath: '/vision/wasm/vision_wasm_internal.wasm' };
  // The graphics card when there is one; plain processor otherwise.
  for (const delegate of cpuOnly ? (['CPU'] as const) : (['GPU', 'CPU'] as const)) {
    try {
      scope.ModuleFactory = factory;
      face = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/vision/face_landmarker.task', delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      scope.ModuleFactory = factory;
      hands = await GestureRecognizer.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/vision/gesture_recognizer.task', delegate },
        runningMode: 'VIDEO',
        numHands: 2,
      });
      return delegate;
    } catch (err) {
      if (delegate === 'CPU') throw err;
    }
  }
  throw new Error('No tracker could start.');
}

port.onmessage = (ev) => {
  const msg = ev.data as { type: 'init'; cpu: boolean } | { type: 'frame'; bitmap: ImageBitmap; at: number; hands: boolean };
  if (msg.type === 'init') {
    init(msg.cpu).then(
      (delegate) => port.postMessage({ type: 'ready', delegate }),
      (err) => port.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }),
    );
    return;
  }
  const { bitmap } = msg;
  const out: FrameResult = { type: 'result', aspect: bitmap.width / Math.max(1, bitmap.height) };
  try {
    if (!face || !hands) return;
    // The trackers want times that only go up.
    stamp = Math.max(stamp + 1, Math.round(msg.at));
    const seen = face.detectForVideo(bitmap, stamp);
    const marks = seen.faceLandmarks[0];
    if (marks) {
      const shapes = new Map(seen.faceBlendshapes[0]?.categories.map((c) => [c.categoryName, c.score]) ?? []);
      const pose = seen.facialTransformationMatrixes[0]?.data;
      out.face = {
        x: marks[1].x,
        y: marks[1].y,
        smile: ((shapes.get('mouthSmileLeft') ?? 0) + (shapes.get('mouthSmileRight') ?? 0)) / 2,
        jaw: shapes.get('jawOpen') ?? 0,
        pose: pose ? Array.from(pose) : undefined,
      };
    }
    if (msg.hands) {
      const found = hands.recognizeForVideo(bitmap, stamp);
      out.hands = found.landmarks.map((hand, i) => {
        const world = found.worldLandmarks[i];
        return {
          marks: hand.map((p) => [p.x, p.y] as [number, number]),
          finger: world ? [world[8].x - world[5].x, world[8].y - world[5].y, world[8].z - world[5].z] : undefined,
          sign: found.gestures[i]?.[0]?.categoryName ?? 'None',
          sure: found.gestures[i]?.[0]?.score ?? 0,
        };
      });
    }
  } catch (err) {
    console.warn('[eyes]', err);
  } finally {
    bitmap.close();
    port.postMessage(out);
  }
};
