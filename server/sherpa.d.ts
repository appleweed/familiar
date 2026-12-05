// The parts of sherpa-onnx-node this project uses. The package ships no type declarations.
declare module 'sherpa-onnx-node' {
  class Vad {
    constructor(config: object, bufferSizeInSeconds: number);
    acceptWaveform(samples: Float32Array): void;
    isEmpty(): boolean;
    isDetected(): boolean;
    pop(): void;
    front(enableExternalBuffer?: boolean): { samples: Float32Array; start: number };
    flush(): void;
    reset(): void;
  }
  class OfflineStream {
    acceptWaveform(obj: { samples: Float32Array; sampleRate: number }): void;
  }
  class OfflineRecognizer {
    static createAsync(config: object): Promise<OfflineRecognizer>;
    createStream(): OfflineStream;
    decodeAsync(stream: OfflineStream): Promise<{ text: string }>;
  }
  class SpeakerEmbeddingExtractor {
    constructor(config: object);
    readonly dim: number;
    createStream(): { acceptWaveform(obj: { samples: Float32Array; sampleRate: number }): void };
    isReady(stream: object): boolean;
    compute(stream: object, enableExternalBuffer?: boolean): Float32Array;
  }
  class OfflineTts {
    static createAsync(config: object): Promise<OfflineTts>;
    readonly numSpeakers: number;
    readonly sampleRate: number;
    generateAsync(obj: {
      text: string;
      sid: number;
      speed: number;
      enableExternalBuffer?: boolean;
      generationConfig?: GenerationConfig;
    }): Promise<{ samples: Float32Array; sampleRate: number }>;
  }
  /** Extra directions for one piece of speech. Phonemes given here are spoken in place of the text. */
  class GenerationConfig {
    constructor(config: { sid: number; speed: number; phonemeCodepoints?: number[][] });
  }
  const sherpa: {
    Vad: typeof Vad;
    OfflineRecognizer: typeof OfflineRecognizer;
    SpeakerEmbeddingExtractor: typeof SpeakerEmbeddingExtractor;
    OfflineTts: typeof OfflineTts;
    GenerationConfig: typeof GenerationConfig;
  };
  export default sherpa;
}
