import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  Crosshair,
  ImagePlus,
  RotateCcw,
  Scan,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppSettings,
  BrickognizeItem,
  MatchCandidate,
  ScannerStatus,
  ScanMatchResult,
  UndoAction,
  UserSet,
} from '../types/bricks';
import {
  calculateSetStats,
  computeFrameDifference,
  evaluateScannerTrigger,
  formatGermanNumber,
  formatGermanPercent,
  matchBrickognizeItems,
} from '../utils/sortingLogic';
import {
  extractDominantBrickColor,
  parseHexRgb,
  rgbToHex,
  type RgbColor,
} from '../utils/colorDetection';
import { recognizeBrickImage } from '../services/brickognizeApi';
import { speakText } from '../utils/audioSpeech';
import { PartImage } from './PartImage';

interface ScannerViewProps {
  sets: UserSet[];
  settings: AppSettings;
  undoStack: UndoAction[];
  flashedSetId: string | null;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAcceptMatch: (candidate: MatchCandidate) => void;
  onUndoLast: () => void;
  onOpenSetDetail: (setId: string) => void;
}

const BASE_PREFIX = (import.meta.env.BASE_URL || './').replace(/\/?$/, '/');

const SAMPLE_TEST_BRICKS = [
  {
    id: 'red-2x4',
    label: 'Beispiel: 2x4 Stein Rot',
    src: `${BASE_PREFIX}src/assets/images/test_brick_red_2x4_1797426519240.jpg`,
  },
  {
    id: 'blue-1x2',
    label: 'Beispiel: 1x2 Platte Blau',
    src: `${BASE_PREFIX}src/assets/images/test_plate_blue_1x2_1797426520947.jpg`,
  },
];

const DIFF_W = 160;
const DIFF_H = 120;

async function extractColorFromImageUrl(
  imageUrl: string
): Promise<RgbColor | null> {
  if (typeof document === 'undefined' || !imageUrl) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = imageUrl;
    });

    const maxDim = 160;
    const w = Math.max(
      16,
      Math.round(
        img.naturalWidth >= img.naturalHeight
          ? maxDim
          : (img.naturalWidth / Math.max(1, img.naturalHeight)) * maxDim
      )
    );
    const h = Math.max(
      16,
      Math.round(
        img.naturalHeight >= img.naturalWidth
          ? maxDim
          : (img.naturalHeight / Math.max(1, img.naturalWidth)) * maxDim
      )
    );

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    return extractDominantBrickColor({ imageData: data, width: w, height: h });
  } catch {
    return null;
  }
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  sets,
  settings,
  undoStack,
  flashedSetId,
  onUpdateSettings,
  onAcceptMatch,
  onUndoLast,
  onOpenSetDetail,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevFrameRef = useRef<Uint8ClampedArray | null>(null);
  const bgFrameRef = useRef<Uint8ClampedArray | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [preferEnvironment, setPreferEnvironment] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [hasBackground, setHasBackground] = useState(false);
  const [bgPreviewUrl, setBgPreviewUrl] = useState<string | null>(null);
  const [autoScanEnabled, setAutoScanEnabled] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<ScannerStatus>('idle');
  const [motionDiff, setMotionDiff] = useState(0);
  const [objectDiff, setObjectDiff] = useState(0);

  const [scanResult, setScanResult] = useState<ScanMatchResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [testPreviewUrl, setTestPreviewUrl] = useState<string | null>(null);

  const isLockedRef = useRef(false);
  const isAnalyzingRef = useRef(false);

  const activeSets = [...sets]
    .filter((s) => s.active)
    .sort((a, b) => a.priority - b.priority);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list.filter((d) => d.kind === 'videoinput');
      setDevices(videoInputs);
      if (!selectedDeviceId && videoInputs.length > 0) {
        setSelectedDeviceId(videoInputs[0].deviceId);
      }
    } catch {
      // Ignore enumerate failure before permission
    }
  }, [selectedDeviceId]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setAutoScanEnabled(false);
    setScannerStatus(scanResult ? 'confirm' : 'idle');
  }, [scanResult]);

  const startCamera = useCallback(
    async (overrideDeviceId?: string, overrideEnv?: boolean) => {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Kamera-API wird in diesem Browser/Kontext nicht unterstützt. Nutze alternativ den Test-Bild-Upload.'
        );
        return;
      }

      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
      }

      const useEnv = overrideEnv ?? preferEnvironment;
      const devId = overrideDeviceId ?? selectedDeviceId;

      const videoConstraints: MediaTrackConstraints = devId
        ? {
            deviceId: { exact: devId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: useEnv ? { ideal: 'environment' } : 'user',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraActive(true);
        setTestPreviewUrl(null);
        setScannerStatus(isLockedRef.current ? 'confirm' : 'ready');
        await refreshDevices();
      } catch (err) {
        setCameraActive(false);
        setCameraError(
          err instanceof Error
            ? `Kamera konnte nicht gestartet werden (${err.message}). Prüfe Berechtigungen oder nutze den Test-Bild-Upload.`
            : 'Kamera-Zugriff verweigert. Nutze alternativ den Test-Bild-Upload.'
        );
      }
    },
    [preferEnvironment, refreshDevices, selectedDeviceId]
  );

  useEffect(() => {
    refreshDevices();
    return () => {
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
      }
    };
  }, [refreshDevices]);

  const announceMatch = useCallback(
    (candidates: MatchCandidate[]) => {
      if (!settings.speechEnabled) return;
      if (candidates.length === 0) {
        speakText('Überschuss-Haufen');
        return;
      }
      const top = candidates[0];
      speakText(`Haufen ${top.set_priority}, ${top.part.color_name}`);
    },
    [settings.speechEnabled]
  );

  const runRecognitionOnBlob = useCallback(
    async (
      blob: Blob,
      previewDataUrl: string,
      precomputedColor?: RgbColor | null
    ) => {
      if (isAnalyzingRef.current) return;
      isAnalyzingRef.current = true;
      isLockedRef.current = true;
      setScannerStatus('analyzing');
      setScanError(null);

      try {
        const [items, detectedColor] = await Promise.all([
          recognizeBrickImage(blob, settings.useCorsProxyFallback),
          precomputedColor !== undefined
            ? Promise.resolve(precomputedColor)
            : extractColorFromImageUrl(previewDataUrl),
        ]);

        if (items.length === 0) {
          setScanError(
            'Brickognize hat keinen Stein erkannt. Bitte Stein neu platzieren oder erneut scannen.'
          );
          isLockedRef.current = false;
          setScannerStatus(cameraActive ? 'ready' : 'idle');
          return;
        }

        const matched = matchBrickognizeItems(
          items,
          sets,
          settings.includeSpares,
          undefined,
          detectedColor
        );

        const result: ScanMatchResult = {
          topItems: matched.topItems,
          activeDesignId: matched.activeDesignId,
          candidates: matched.candidates,
          selectedCandidateIndex: 0,
          isSurplus: matched.candidates.length === 0,
          capturedDataUrl: previewDataUrl,
          detectedColorHex: detectedColor ? rgbToHex(detectedColor) : null,
          timestamp: Date.now(),
        };

        setScanResult(result);
        setScannerStatus('confirm');
        announceMatch(matched.candidates);
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'Fehler bei der Bilderkennung.'
        );
        isLockedRef.current = false;
        setScannerStatus('error');
      } finally {
        isAnalyzingRef.current = false;
      }
    },
    [announceMatch, cameraActive, sets, settings.includeSpares, settings.useCorsProxyFallback]
  );

  const captureFromVideoAndScan = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;

    let canvas = captureCanvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      captureCanvasRef.current = canvas;
    }

    const maxW = 1024;
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    canvas.width = Math.max(320, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(240, Math.round(video.videoHeight * scale));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Extract brick color at calibrated background dimensions (DIFF_W x DIFF_H)
    let detectedColor: RgbColor | null = null;
    let diffCanvas = diffCanvasRef.current;
    if (!diffCanvas) {
      diffCanvas = document.createElement('canvas');
      diffCanvas.width = DIFF_W;
      diffCanvas.height = DIFF_H;
      diffCanvasRef.current = diffCanvas;
    }
    const diffCtx = diffCanvas.getContext('2d', { willReadFrequently: true });
    if (diffCtx) {
      diffCtx.drawImage(video, 0, 0, DIFF_W, DIFF_H);
      const frameBytes = diffCtx.getImageData(0, 0, DIFF_W, DIFF_H).data;
      detectedColor = extractDominantBrickColor({
        imageData: frameBytes,
        width: DIFF_W,
        height: DIFF_H,
        bgData: bgFrameRef.current,
      });
    }

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas!.toBlob(resolve, 'image/jpeg', 0.9)
    );
    if (!blob) return;

    await runRecognitionOnBlob(blob, dataUrl, detectedColor);
  }, [runRecognitionOnBlob]);

  const handleCalibrateBackground = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return;

    let canvas = diffCanvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = DIFF_W;
      canvas.height = DIFF_H;
      diffCanvasRef.current = canvas;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, DIFF_W, DIFF_H);
    const imgData = ctx.getImageData(0, 0, DIFF_W, DIFF_H);
    bgFrameRef.current = new Uint8ClampedArray(imgData.data);
    prevFrameRef.current = new Uint8ClampedArray(imgData.data);
    setHasBackground(true);
    setBgPreviewUrl(canvas.toDataURL('image/jpeg', 0.7));
    setMotionDiff(0);
    setObjectDiff(0);
  }, []);

  // 300ms Two-Stage Motion & Background Subtraction Loop
  useEffect(() => {
    if (!cameraActive) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      if (isAnalyzingRef.current) return;

      let canvas = diffCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = DIFF_W;
        canvas.height = DIFF_H;
        diffCanvasRef.current = canvas;
      }

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, DIFF_W, DIFF_H);
      const currentData = ctx.getImageData(0, 0, DIFF_W, DIFF_H).data;

      const mDiff = prevFrameRef.current
        ? computeFrameDifference(currentData, prevFrameRef.current)
        : 0;
      const oDiff = bgFrameRef.current
        ? computeFrameDifference(currentData, bgFrameRef.current)
        : 0;

      prevFrameRef.current = new Uint8ClampedArray(currentData);
      setMotionDiff(mDiff);
      setObjectDiff(oDiff);

      if (isLockedRef.current) {
        setScannerStatus('confirm');
        return;
      }

      if (!autoScanEnabled || !bgFrameRef.current) {
        setScannerStatus('ready');
        return;
      }

      const evaluation = evaluateScannerTrigger({
        motionDiff: mDiff,
        objectDiff: oDiff,
        motionThreshold: settings.motionThreshold,
        objectThreshold: settings.objectThreshold,
        isLocked: isLockedRef.current,
        hasBackground: Boolean(bgFrameRef.current),
      });

      if (evaluation.state === 'motion') {
        setScannerStatus('motion');
      } else if (evaluation.shouldTrigger) {
        captureFromVideoAndScan();
      } else {
        setScannerStatus('ready');
      }
    }, 300);

    return () => window.clearInterval(timer);
  }, [
    autoScanEnabled,
    cameraActive,
    captureFromVideoAndScan,
    settings.motionThreshold,
    settings.objectThreshold,
  ]);

  const handleRetryScan = useCallback(() => {
    setScanResult(null);
    setScanError(null);
    isLockedRef.current = false;
    setScannerStatus(cameraActive ? 'ready' : 'idle');
  }, [cameraActive]);

  const handleAcceptCurrent = useCallback(() => {
    if (!scanResult || scanResult.candidates.length === 0) return;
    const candidate =
      scanResult.candidates[scanResult.selectedCandidateIndex] ||
      scanResult.candidates[0];
    onAcceptMatch(candidate);
    setScanResult(null);
    setScanError(null);
    isLockedRef.current = false;
    setScannerStatus(cameraActive ? 'ready' : 'idle');
  }, [cameraActive, onAcceptMatch, scanResult]);

  // Keyboard shortcuts: Enter/Space = Accept, Escape/R = Retry, Ctrl+Z = Undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      const isFormInput =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0 && !isFormInput) {
          e.preventDefault();
          onUndoLast();
        }
        return;
      }

      if (isFormInput || !scanResult) return;

      if (e.key === 'Enter' || e.key === ' ') {
        if (scanResult.candidates.length > 0) {
          e.preventDefault();
          handleAcceptCurrent();
        }
      } else if (e.key === 'Escape' || e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleRetryScan();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleAcceptCurrent,
    handleRetryScan,
    onUndoLast,
    scanResult,
    undoStack.length,
  ]);

  const handleSwitchDesignId = (item: BrickognizeItem) => {
    if (!scanResult) return;
    const detectedColor = parseHexRgb(scanResult.detectedColorHex);
    const rematched = matchBrickognizeItems(
      scanResult.topItems,
      sets,
      settings.includeSpares,
      item.id,
      detectedColor
    );
    setScanResult({
      ...scanResult,
      activeDesignId: rematched.activeDesignId,
      candidates: rematched.candidates,
      selectedCandidateIndex: 0,
      isSurplus: rematched.candidates.length === 0,
    });
    announceMatch(rematched.candidates);
  };

  const handleImageFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      setTestPreviewUrl(dataUrl);
      await runRecognitionOnBlob(file, dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const handleSampleBrickTest = async (src: string) => {
    setScanError(null);
    setTestPreviewUrl(src);
    try {
      const res = await fetch(src);
      const blob = await res.blob();
      await runRecognitionOnBlob(blob, src);
    } catch {
      setScanError('Beispiel-Bild konnte nicht geladen werden.');
    }
  };

  const frameClass =
    scannerStatus === 'ready'
      ? 'scanner-frame-ready'
      : scannerStatus === 'motion'
        ? 'scanner-frame-motion'
        : scannerStatus === 'analyzing'
          ? 'scanner-frame-analyzing'
          : scannerStatus === 'confirm'
            ? 'scanner-frame-confirm'
            : 'border border-slate-200 dark:border-slate-800';

  const statusBadgeText =
    scannerStatus === 'ready'
      ? autoScanEnabled
        ? 'Bereit · Auto-Scan aktiv'
        : 'Kamera bereit'
      : scannerStatus === 'motion'
        ? 'Bewegung erkannt — Hand wegziehen'
        : scannerStatus === 'analyzing'
          ? 'KI analysiert Stein...'
          : scannerStatus === 'confirm'
            ? 'Ergebnis prüfen & bestätigen'
            : scannerStatus === 'error'
              ? 'Scan-Fehler'
              : 'Kamera inaktiv — Test-Bild oder Webcam starten';

  const selectedCandidate =
    scanResult && scanResult.candidates.length > 0
      ? scanResult.candidates[scanResult.selectedCandidateIndex] ||
        scanResult.candidates[0]
      : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left 8 columns: Camera Viewport + Controls + Match Result */}
      <div className="lg:col-span-8 space-y-5">
        {/* Camera Viewport with Dynamic RGB Status Frame */}
        <div className="rounded-2xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <h1 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                Kamera-Scanner
              </h1>
              <span
                data-testid="scanner-status-label"
                className="text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                · {statusBadgeText}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ speechEnabled: !settings.speechEnabled })
                }
                className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  settings.speechEnabled
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {settings.speechEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>Sprachausgabe</span>
              </button>

              {undoStack.length > 0 ? (
                <button
                  type="button"
                  onClick={onUndoLast}
                  title="Letzte Buchung rückgängig machen (Strg+Z)"
                  className="min-h-[38px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Rückgängig</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Video / Image Frame */}
          <div
            className={`relative w-full rounded-xl overflow-hidden bg-slate-950 transition-shadow duration-200 ${
              scanResult ? 'h-56 sm:h-72' : 'min-h-[220px] sm:aspect-video max-h-[380px]'
            } ${frameClass}`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${
                cameraActive ? 'block' : 'hidden'
              }`}
            />

            {!cameraActive && (scanResult?.capturedDataUrl || testPreviewUrl) ? (
              <img
                src={scanResult?.capturedDataUrl || testPreviewUrl || ''}
                alt="Aktuelles Test- oder Scan-Bild"
                className="w-full h-full object-contain bg-slate-900"
              />
            ) : null}

            {!cameraActive && !scanResult?.capturedDataUrl && !testPreviewUrl ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-5 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center text-cyan-400">
                  <Camera className="w-6 h-6" />
                </div>
                <div className="max-w-md space-y-1">
                  <p className="font-display text-sm sm:text-base font-semibold text-white">
                    Kamera starten oder Test-Foto auswählen
                  </p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Lege einen LEGO-Stein auf eine ruhige Tischfläche, kalibriere den leeren Tisch und lass Brickognize automatisch erkennen.
                  </p>
                </div>
              </div>
            ) : null}

            {/* Analyzing Scrim */}
            {scannerStatus === 'analyzing' ? (
              <div className="absolute inset-0 bg-slate-950/65 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-white">
                <Sparkles className="w-7 h-7 text-cyan-400 animate-pulse" />
                <span className="font-display text-sm font-semibold">
                  Brickognize analysiert Stein...
                </span>
              </div>
            ) : null}

            {/* Calibrated Thumbnail Badge */}
            {hasBackground && bgPreviewUrl ? (
              <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-black/75 border border-white/15 px-2.5 py-1.5 text-[11px] text-white">
                <img
                  src={bgPreviewUrl}
                  alt="Kalibrierter Tisch"
                  className="w-8 h-6 rounded object-cover border border-white/20"
                />
                <span>Tisch kalibriert</span>
              </div>
            ) : null}
          </div>

          {cameraError ? (
            <div
              role="alert"
              className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200"
            >
              {cameraError}
            </div>
          ) : null}

          {scanError ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3"
            >
              <span>{scanError}</span>
              <button
                type="button"
                onClick={handleRetryScan}
                className="px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-medium shrink-0"
              >
                Zurücksetzen
              </button>
            </div>
          ) : null}

          {/* Scan Result & Target Pile Panel (Promoted immediately under viewport when active) */}
          {scanResult ? (
            <div className="rgb-border-shell" data-testid="scan-result-panel">
              <div className="rounded-[14.5px] bg-slate-50 dark:bg-[#0D121D] p-4 sm:p-5 space-y-4">
                {/* Top-3 Brickognize Mold Selector */}
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Brickognize Top-3 Erkennung (Form umschalten bei Bedarf)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {scanResult.topItems.map((item, idx) => {
                      const active = item.id === scanResult.activeDesignId;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSwitchDesignId(item)}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                            active
                              ? 'border-cyan-500 bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="font-mono font-bold">#{idx + 1}</span>
                          <span className="font-mono">{item.id}</span>
                          <span className="truncate max-w-[140px]">{item.name}</span>
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            {Math.round(item.score * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Target Pile Giant Banner */}
                {selectedCandidate ? (
                  <div className="rounded-xl bg-gradient-to-r from-cyan-500/15 via-blue-500/15 to-violet-500/15 border border-cyan-500/40 p-4 flex flex-col sm:flex-row sm:items-center gap-4">
                    <PartImage
                      src={
                        selectedCandidate.part.part_img_url ||
                        selectedCandidate.brickognize_img_url
                      }
                      alt={selectedCandidate.part.name}
                      colorRgb={selectedCandidate.part.color_rgb}
                      size="lg"
                    />

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div
                        data-testid="target-pile-banner"
                        className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white"
                      >
                        Haufen #{selectedCandidate.set_priority}:{' '}
                        {selectedCandidate.set_name} [{selectedCandidate.set_num}]
                      </div>

                      <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                        {selectedCandidate.part.name}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/25 dark:border-white/30"
                            style={{
                              backgroundColor: `#${selectedCandidate.part.color_rgb}`,
                            }}
                          />
                          <span>{selectedCandidate.part.color_name}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          Design-ID {selectedCandidate.part.part_num}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                          Element-ID {selectedCandidate.part.element_id || '—'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          noch {selectedCandidate.remaining_qty} benötigt
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="surplus-pile-banner"
                    className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/30 p-4 text-center space-y-1"
                  >
                    <div className="font-display text-xl font-extrabold text-amber-800 dark:text-amber-200">
                      Überschuss-Haufen
                    </div>
                    <p className="text-sm text-amber-700 dark:text-amber-300">
                      Design-ID <span className="font-mono font-semibold">{scanResult.activeDesignId}</span> wird in keinem aktiven Set mehr benötigt.
                    </p>
                  </div>
                )}

                {/* Color / Set Candidates when > 1 open match exists */}
                {scanResult.candidates.length > 1 ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium">
                        Passende offene Farb- &amp; Set-Kandidaten ({scanResult.candidates.length})
                      </span>
                      {scanResult.detectedColorHex ? (
                        <span
                          data-testid="detected-color-hint"
                          className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
                        >
                          <span
                            className="w-3 h-3 rounded-full border border-black/25 dark:border-white/30"
                            style={{ backgroundColor: `#${scanResult.detectedColorHex}` }}
                            aria-hidden="true"
                          />
                          <span>Farbvorschlag vorausgewählt (bei Bedarf umstellen)</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {scanResult.candidates.map((cand, idx) => {
                        const isSel = idx === scanResult.selectedCandidateIndex;
                        const isGuessedTop = idx === 0 && Boolean(scanResult.detectedColorHex);
                        return (
                          <button
                            key={`${cand.setId}__${cand.part.key}`}
                            type="button"
                            onClick={() => {
                              setScanResult({
                                ...scanResult,
                                selectedCandidateIndex: idx,
                              });
                              if (settings.speechEnabled) {
                                speakText(
                                  `Haufen ${cand.set_priority}, ${cand.part.color_name}`
                                );
                              }
                            }}
                            className={`text-left rounded-xl border p-2.5 transition-all flex items-center gap-2.5 ${
                              isSel
                                ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/40'
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                            }`}
                          >
                            <span
                              className="w-5 h-5 rounded-full border border-black/20 dark:border-white/25 shrink-0"
                              style={{ backgroundColor: `#${cand.part.color_rgb}` }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                  {cand.part.color_name}
                                </span>
                                {isGuessedTop ? (
                                  <span className="text-[10px] font-semibold text-cyan-600 dark:text-cyan-400 shrink-0">
                                    Vorschlag
                                  </span>
                                ) : null}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                Haufen #{cand.set_priority} · {cand.remaining_qty} offen
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-3">
                  {selectedCandidate ? (
                    <button
                      type="button"
                      onClick={handleAcceptCurrent}
                      className="flex-1 min-w-[200px] min-h-[46px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Check className="w-5 h-5" />
                      <span>Annehmen (Enter / Leertaste)</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={handleRetryScan}
                    className="min-h-[46px] px-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-sm inline-flex items-center justify-center gap-2"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Wiederholen (Esc / R)</span>
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Camera & Trigger Controls Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            {cameraActive ? (
              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[42px] px-3.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CameraOff className="w-4 h-4" />
                <span>Kamera stoppen</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => startCamera()}
                className="min-h-[42px] px-3.5 rounded-lg bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950 hover:opacity-90 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Camera className="w-4 h-4" />
                <span>Kamera starten</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCalibrateBackground}
              disabled={!cameraActive}
              className="min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Crosshair className="w-4 h-4 text-cyan-500" />
              <span>Leeren Tisch kalibrieren</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoScanEnabled((prev) => !prev)}
              disabled={!cameraActive || !hasBackground}
              className={`min-h-[42px] px-3.5 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 transition-colors ${
                autoScanEnabled
                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
              }`}
            >
              <span>Auto-Scan: {autoScanEnabled ? 'Ein' : 'Aus'}</span>
            </button>

            <button
              type="button"
              onClick={captureFromVideoAndScan}
              disabled={!cameraActive || scannerStatus === 'analyzing'}
              className="min-h-[42px] px-4 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-40 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Scan className="w-4 h-4" />
              <span>Jetzt scannen</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageFileUpload}
              className="hidden"
              aria-label="Test-Bild für Steindetektion hochladen"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ImagePlus className="w-4 h-4 text-violet-500" />
              <span>Test-Bild hochladen</span>
            </button>
          </div>

          {/* Camera Device Selector + Sensitivity + Quick Sample Test Buttons */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="camera-device-select"
                  className="text-slate-500 dark:text-slate-400 shrink-0"
                >
                  Kamera:
                </label>
                <select
                  id="camera-device-select"
                  value={selectedDeviceId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedDeviceId(id);
                    if (cameraActive) startCamera(id);
                  }}
                  className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-slate-800 dark:text-slate-100"
                >
                  {devices.length === 0 ? (
                    <option value="">Standard-Kamera</option>
                  ) : (
                    devices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Kamera ${idx + 1}`}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const next = !preferEnvironment;
                    setPreferEnvironment(next);
                    setSelectedDeviceId('');
                    if (cameraActive) startCamera('', next);
                  }}
                  className={`h-9 px-2.5 rounded-lg border whitespace-nowrap ${
                    preferEnvironment
                      ? 'border-cyan-500/50 text-cyan-600 dark:text-cyan-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500'
                  }`}
                >
                  Rückkamera
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-slate-500 dark:text-slate-400">
                  Schnell-Test:
                </span>
                {SAMPLE_TEST_BRICKS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSampleBrickTest(sample.src)}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition-colors whitespace-nowrap"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="motion-threshold-slider"
                  className="text-slate-500 dark:text-slate-400"
                >
                  Bewegungsschwelle ({settings.motionThreshold.toFixed(1)} %)
                </label>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  Aktuell: {motionDiff.toFixed(1)} %
                </span>
              </div>
              <input
                id="motion-threshold-slider"
                type="range"
                min={0.5}
                max={6.0}
                step={0.1}
                value={settings.motionThreshold}
                onChange={(e) =>
                  onUpdateSettings({ motionThreshold: Number(e.target.value) })
                }
                className="w-full accent-amber-500"
              />

              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="object-threshold-slider"
                  className="text-slate-500 dark:text-slate-400"
                >
                  Objekt-Empfindlichkeit ({settings.objectThreshold.toFixed(1)} %)
                </label>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  Aktuell: {objectDiff.toFixed(1)} %
                </span>
              </div>
              <input
                id="object-threshold-slider"
                type="range"
                min={1.0}
                max={15.0}
                step={0.5}
                value={settings.objectThreshold}
                onChange={(e) =>
                  onUpdateSettings({ objectThreshold: Number(e.target.value) })
                }
                className="w-full accent-cyan-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right 4 columns: Live Mini Set Progress + Recent Bookings */}
      <aside className="lg:col-span-4 space-y-5">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Live-Fortschritt je Haufen
            </h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {activeSets.length} aktiv
            </span>
          </div>

          {activeSets.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
              Keine aktiven Sets vorhanden. Aktiviere oder lade ein Set im Tab „Sets“.
            </p>
          ) : (
            <div className="space-y-3">
              {activeSets.map((set) => {
                const stats = calculateSetStats(set.parts, settings.includeSpares);
                const isFlashed = flashedSetId === set.id;
                return (
                  <button
                    key={set.id}
                    type="button"
                    onClick={() => onOpenSetDetail(set.id)}
                    data-testid={`mini-set-${set.set_num}`}
                    className={`w-full text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 hover:border-cyan-500/60 transition-colors space-y-2 ${
                      isFlashed ? 'animate-set-flash border-cyan-400' : ''
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-400 shrink-0">
                        Haufen #{set.priority} · {set.set_num}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                        {formatGermanPercent(stats.percentage)} %
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {set.name}
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full rgb-progress-bar transition-[width] duration-300"
                        style={{
                          width: `${Math.max(
                            stats.found > 0 ? 2 : 0,
                            stats.percentage
                          )}%`,
                        }}
                      />
                    </div>
                    <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        {formatGermanNumber(stats.found)} /{' '}
                        {formatGermanNumber(stats.needed)} Teile
                      </span>
                      <span>{formatGermanNumber(stats.remaining)} offen</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Bookings + Undo */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Letzte Buchungen
            </h2>
            {undoStack.length > 0 ? (
              <button
                type="button"
                onClick={onUndoLast}
                className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Rückgängig</span>
              </button>
            ) : null}
          </div>

          {undoStack.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Noch keine Steine in dieser Sitzung eingebucht.
            </p>
          ) : (
            <ul className="space-y-2">
              {undoStack.slice(0, 5).map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center gap-2.5 text-xs border-b border-slate-100 dark:border-slate-800/70 pb-2 last:border-b-0 last:pb-0"
                >
                  <span
                    className="w-3 h-3 rounded-full border border-black/20 dark:border-white/25 shrink-0"
                    style={{ backgroundColor: `#${entry.color_rgb}` }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {entry.part_name} ({entry.color_name})
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      +1 → Haufen #{entry.set_priority} [{entry.set_num}]
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
};
