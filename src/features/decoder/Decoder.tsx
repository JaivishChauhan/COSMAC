import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  AlertCircle,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  ScanLine,
  Upload,
  X,
} from "lucide-react";
import { SectionHead } from "@/features/landing/SectionHead";
import {
  ALL_DECODER_PALETTES,
  HIGH_RES_DECODE_MAX_SIDE,
  decodeFrame,
  imageFileToFrame,
  videoToFrame,
  type LatticeScanHit,
  type RgbaFrame,
} from "@/features/studio/cosmac";
import type { DecodeRequest, DecodeResponse } from "./decode.worker";

const DECODE_TIMEOUT_MS = 12_000;

interface Pending {
  readonly resolve: (response: DecodeResponse & { timedOut?: boolean }) => void;
  readonly timer: number;
}

export function Decoder() {
  const [hit, setHit] = useState<LatticeScanHit | null>(null);
  const [timing, setTiming] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const copyTimerRef = useRef<number>(0);

  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const previewRef = useRef<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, Pending>());
  const requestRef = useRef(0);
  const activeJobRef = useRef(0);
  const dragDepthRef = useRef(0);
  const handleFileRef = useRef<(file: File) => void>(() => {});

  const failAndRespawnWorker = (reason: "timedOut" | "error" = "error") => {
    const previous = workerRef.current;
    workerRef.current = null;
    if (previous) previous.terminate();
    for (const [id, pending] of pendingRef.current) {
      window.clearTimeout(pending.timer);
      if (reason === "timedOut") {
        pending.resolve({ id, hit: null, ms: DECODE_TIMEOUT_MS, timedOut: true });
      } else {
        pending.resolve({ id, hit: null, ms: 0, error: "Decoder worker crashed" });
      }
    }
    pendingRef.current.clear();
  };

  const warmWorker = (worker: Worker) => {
    // Run a tiny blank frame on mount so V8 compiles the decode path before the first upload.
    const width = 16;
    const height = 16;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);
    const request: DecodeRequest = {
      id: 0,
      rgba,
      width,
      height,
      fallbackPalettes: ALL_DECODER_PALETTES,
      rotations: false,
    };
    worker.postMessage(request, [rgba.buffer]);
  };

  const createWorker = () => {
    const worker = new Worker(new URL("./decode.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<DecodeResponse>) => {
      const pending = pendingRef.current.get(event.data.id);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      pendingRef.current.delete(event.data.id);
      pending.resolve(event.data);
    };
    worker.onerror = () => {
      failAndRespawnWorker("error");
    };
    worker.onmessageerror = () => {
      failAndRespawnWorker("error");
    };
    warmWorker(worker);
    return worker;
  };

  useEffect(() => {
    const worker = createWorker();
    workerRef.current = worker;
    return () => {
      for (const [, pending] of pendingRef.current) {
        window.clearTimeout(pending.timer);
      }
      pendingRef.current.clear();
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      window.clearTimeout(copyTimerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable]")) return;
      const item = Array.from(event.clipboardData?.items ?? []).find((entry) =>
        entry.type.startsWith("image/"),
      );
      const file = item?.getAsFile();
      if (!file) return;
      event.preventDefault();
      handleFileRef.current(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  function decodeInWorker(
    frame: RgbaFrame,
    rotations = true,
  ): Promise<DecodeResponse & { timedOut?: boolean }> {
    let worker = workerRef.current;
    if (!worker) {
      try {
        worker = createWorker();
        workerRef.current = worker;
      } catch {
        const started = performance.now();
        const hit = decodeFrame(frame, rotations, ALL_DECODER_PALETTES);
        return Promise.resolve({ id: -1, hit, ms: performance.now() - started });
      }
    }
    const id = ++requestRef.current;
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        if (!pendingRef.current.has(id)) return;
        failAndRespawnWorker("timedOut");
      }, DECODE_TIMEOUT_MS);
      pendingRef.current.set(id, { resolve, timer });
      const request: DecodeRequest = {
        id,
        rgba: frame.rgba,
        width: frame.width,
        height: frame.height,
        palette: frame.palette,
        fallbackPalettes: frame.palette ? undefined : ALL_DECODER_PALETTES,
        rotations,
      };
      worker.postMessage(request, [frame.rgba.buffer]);
    });
  }

  function stopCamera() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }

  function setPreviewUrl(url: string | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  }

  async function handleFile(file: File, showPreview = true) {
    if (cameraOn) stopCamera();
    const jobId = ++activeJobRef.current;
    setHit(null);
    setTiming(null);
    setError(null);
    setReading(true);
    setPreviewUrl(showPreview ? URL.createObjectURL(file) : null);
    try {
      const frame = await imageFileToFrame(file);
      if (jobId !== activeJobRef.current) return;
      const firstMaxSide = Math.max(frame.width, frame.height);
      let result = await decodeInWorker(frame);
      if (jobId !== activeJobRef.current) return;
      if (!result.hit && !result.timedOut && firstMaxSide >= 1400) {
        const hiResFrame = await imageFileToFrame(file, HIGH_RES_DECODE_MAX_SIDE);
        if (jobId !== activeJobRef.current) return;
        if (Math.max(hiResFrame.width, hiResFrame.height) > firstMaxSide) {
          result = await decodeInWorker(hiResFrame);
          if (jobId !== activeJobRef.current) return;
        }
      }
      if (result.hit) {
        setHit(result.hit);
        setTiming(result.ms);
      } else if (result.timedOut) {
        setError(
          "Decoder timed out on this image (12s limit). Try a tighter crop, lower resolution, or re-export the symbol.",
        );
      } else if (result.error) {
        setError(result.error);
      } else {
        setError(
          "No COSMAC symbol found. The decoder straightens tilted and off-centre frames on its own, but the timing strip along the symbol's top edge has to be in view.",
        );
      }
    } catch {
      if (jobId === activeJobRef.current) {
        setError("That file could not be read as an image.");
      }
    } finally {
      if (jobId === activeJobRef.current) {
        setReading(false);
      }
    }
  }

  handleFileRef.current = handleFile;

  function dragHasFiles(event: DragEvent<HTMLElement>) {
    return event.dataTransfer.types.includes("Files");
  }

  function onDragEnter(event: DragEvent<HTMLElement>) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent<HTMLElement>) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave() {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  async function startCamera() {
    const jobId = ++activeJobRef.current;
    setError(null);
    setHit(null);
    setTiming(null);
    setPreviewUrl(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        window.isSecureContext
          ? "This browser does not expose a camera API."
          : "The camera needs an HTTPS page (localhost works too).",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (jobId !== activeJobRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (jobId !== activeJobRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        video.srcObject = null;
        return;
      }
      setCameraOn(true);
      timerRef.current = window.setInterval(async () => {
        if (busyRef.current || video.readyState < 2 || video.videoWidth === 0) return;
        if (jobId !== activeJobRef.current || streamRef.current === null) return;
        busyRef.current = true;
        try {
          const frame = videoToFrame(video, 1400);
          const result = await decodeInWorker(frame, false);
          if (jobId !== activeJobRef.current || streamRef.current === null) return;
          if (result.hit) {
            setHit(result.hit);
            setTiming(result.ms);
            stopCamera();
          }
        } catch {
          if (jobId !== activeJobRef.current || streamRef.current === null) return;
          setError("The camera frame could not be decoded.");
          stopCamera();
        } finally {
          busyRef.current = false;
        }
      }, 500);
    } catch (err) {
      if (jobId !== activeJobRef.current) return;
      const denied = err instanceof Error && err.name === "NotAllowedError";
      setError(denied ? "Camera permission was denied." : "The camera could not be started.");
    }
  }

  function clearAll() {
    activeJobRef.current += 1;
    if (cameraOn) stopCamera();
    setPreviewUrl(null);
    setHit(null);
    setTiming(null);
    setError(null);
    setReading(false);
    setCopiedText(false);
  }

  async function copyDecodedText() {
    if (!hit) return;
    try {
      await navigator.clipboard.writeText(hit.text);
      setCopiedText(true);
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      setError("Could not copy text to clipboard.");
    }
  }

  const decodedUrl = (() => {
    if (!hit) return null;
    try {
      const parsed = new URL(hit.text.trim());
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
    } catch {
      return null;
    }
  })();

  return (
    <section id="decoder" className="section">
      <SectionHead
        index="02"
        title="Decode"
        intro="Drop or paste a symbol, or point a camera at one. The same codec that draws it reads it back locally, straightening tilted frames before it gives up."
      />

      <div
        className={`decoder${dragging ? " is-dragging" : ""}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div className="decoder-input">
          <div className={`decoder-stage${preview || cameraOn ? " has-media" : ""}`}>
            <video
              ref={videoRef}
              className={`decoder-video${cameraOn ? " is-on" : ""}`}
              playsInline
              muted
              aria-label="Camera preview"
            />

            {preview && !cameraOn && (
              <img className="decoder-preview-img" src={preview} alt="Uploaded symbol" />
            )}

            {!preview && !cameraOn && (
              <button
                type="button"
                className="drop"
                onClick={() => fileRef.current?.click()}
              >
                <span className="drop-icon" aria-hidden="true">
                  <Upload size={18} strokeWidth={1.8} />
                </span>
                <span className="drop-title">Drop symbol image here</span>
                <span className="drop-sub">
                  PNG, SVG, JPG, WebP, JXL, PDF · click to browse or press{" "}
                  <kbd className="decoder-kbd">Ctrl+V</kbd>
                </span>
              </button>
            )}

            {(preview || cameraOn) && (
              <div className="decoder-stage-bar">
                <button
                  type="button"
                  className="decoder-stage-btn"
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  className="decoder-stage-btn"
                  aria-label="Clear image"
                  onClick={clearAll}
                >
                  <X size={13} strokeWidth={2} aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
            )}

            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf,.jxl,.pdf"
              className="visually-hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = "";
              }}
            />
          </div>

          <div className="camera-row">
            {cameraOn ? (
              <button className="btn btn-ghost decoder-cam-btn" type="button" onClick={stopCamera}>
                <CameraOff size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>Stop camera</span>
              </button>
            ) : (
              <button className="btn decoder-cam-btn" type="button" onClick={startCamera}>
                <Camera size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>Use camera</span>
              </button>
            )}
            <span className="field-hint">
              Runs locally in a worker. Tilted, dim, and cropped frames are straightened automatically.
            </span>
            <div className="decoder-beta-warn" role="alert">
              <AlertCircle size={14} strokeWidth={2.1} aria-hidden="true" />
              <span>
                <strong>Decoder update in progress:</strong> This build may stall or fail to decode
                higher-grid codes.
              </span>
            </div>
          </div>
        </div>

        <div
          className={`verdict${hit ? " is-hit" : error ? " is-miss" : reading ? " is-reading" : ""}`}
          role="status"
          aria-live="polite"
        >
          <div className="verdict-head">
            <span className="verdict-pill">
              {reading ? (
                <Loader2 size={13} strokeWidth={2.2} className="verdict-spin" aria-hidden="true" />
              ) : hit ? (
                <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden="true" />
              ) : error ? (
                <AlertCircle size={13} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <ScanLine size={13} strokeWidth={2} aria-hidden="true" />
              )}
              <span>
                {reading ? "Reading…" : hit ? "Decoded" : error ? "No read" : "Ready"}
              </span>
            </span>
            {hit && timing !== null && (
              <span className="verdict-time">{timing.toFixed(1)} ms</span>
            )}
          </div>

          {hit ? (
            <div className="verdict-body">
              <div className="verdict-payload-box">
                <p className="verdict-text">{hit.text}</p>
              </div>
              <div className="verdict-actions">
                <button
                  type="button"
                  className="btn decoder-action-btn"
                  onClick={() => void copyDecodedText()}
                >
                  {copiedText ? (
                    <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Copy size={13} strokeWidth={1.9} aria-hidden="true" />
                  )}
                  <span>{copiedText ? "Copied" : "Copy text"}</span>
                </button>
                {decodedUrl && (
                  <a
                    className="btn btn-ghost decoder-action-btn"
                    href={decodedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink size={13} strokeWidth={1.9} aria-hidden="true" />
                    <span>Open link</span>
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="verdict-empty">
              <p className="verdict-placeholder">
                {reading
                  ? "Straightening frame and reading modules…"
                  : error ??
                    (cameraOn
                      ? "Point camera at a COSMAC symbol with the timing strip in view."
                      : "Drop, paste, or scan a symbol to decode its payload here.")}
              </p>
            </div>
          )}

          <p className="verdict-foot">
            Transparent PNG/SVG/WebP/JXL/PDF files are composited onto white automatically before decoding.
          </p>
        </div>
      </div>
    </section>
  );
}
