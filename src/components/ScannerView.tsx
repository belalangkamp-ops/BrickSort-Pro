import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  Crosshair,
  ImagePlus,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Scan,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  BookingScanContext,
  BrickognizeItem,
  MatchCandidate,
  ScannerStatus,
  ScanMatchResult,
  UndoAction,
  UserSet,
} from '../types/bricks';
import {
  applySetPartAdjustments,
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
import {
  getNextCandidateIndex,
  resolveScannerShortcut,
} from '../utils/scannerShortcuts';
import {
  AUTO_SCAN_COOLDOWN_MS,
  createActivePostAcceptGuard,
  createInactivePostAcceptGuard,
  createInitialAutoScanGuardState,
  evaluatePostAcceptGuard,
  getAutoScanCooldownRemainingMs,
  recordAutoScanOutcome,
  type AutoScanGuardState,
  type PostAcceptGuardState,
} from '../utils/backgroundDrift';
import {
  loadCalibratedTableBackground,
  loadCameraPreferences,
  resolvePreferredCameraDeviceId,
  saveCalibratedTableBackground,
  saveCameraPreferences,
} from '../utils/cameraStorage';
import { recognizeBrickImage } from '../services/brickognizeApi';
import { speakText } from '../utils/audioSpeech';
import { PartImage } from './PartImage';

interface ScannerViewProps {
  sets: UserSet[];
  settings: AppSettings;
  undoStack: UndoAction[];
  flashedSetId: string | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAcceptMatch: (candidate: MatchCandidate, scanContext?: BookingScanContext) => void;
  onUndoLast: () => void;
  onUndoBooking: (undoId: string) => void;
  onReassignBooking: (
    undoId: string,
    candidate: MatchCandidate,
    updatedScanContext?: BookingScanContext
  ) => void;
  onOpenSetDetail: (setId: string) => void;
}

interface BookingRerollState {
  bookingId: string;
  topItems: BrickognizeItem[];
  activeDesignId: string;
  candidates: MatchCandidate[];
  selectedCandidateIndex: number;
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
const SPOTLIGHT_DURATION_MS = 1200;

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
  isFullscreen,
  onToggleFullscreen,
  onUpdateSettings,
  onAcceptMatch,
  onUndoLast,
  onUndoBooking,
  onReassignBooking,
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
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => loadCameraPreferences().selectedDeviceId
  );
  const [selectedDeviceLabel, setSelectedDeviceLabel] = useState<string>(
    () => loadCameraPreferences().selectedDeviceLabel
  );
  const [preferEnvironment, setPreferEnvironment] = useState<boolean>(
    () => loadCameraPreferences().preferEnvironment
  );
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [hasBackground, setHasBackground] = useState(false);
  const [bgPreviewUrl, setBgPreviewUrl] = useState<string | null>(null);
  const [autoScanEnabled, setAutoScanEnabled] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<ScannerStatus>('idle');
  const [motionDiff, setMotionDiff] = useState(0);
  const [objectDiff, setObjectDiff] = useState(0);

  const [scanResult, setScanResult] = useState<ScanMatchResult | null>(null);
  const [isHeroOverlayActive, setIsHeroOverlayActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [testPreviewUrl, setTestPreviewUrl] = useState<string | null>(null);

  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [rerollState, setRerollState] = useState<BookingRerollState | null>(null);
  const [isRerollingAi, setIsRerollingAi] = useState(false);
  const [rerollError, setRerollError] = useState<string | null>(null);
  const [driftStatusHint, setDriftStatusHint] = useState<
    'idle' | 'slip_recalibrated'
  >('idle');
  const [autoScanCooldownSec, setAutoScanCooldownSec] = useState(0);
  const [waitingForBrickRemoval, setWaitingForBrickRemoval] = useState(false);

  const isLockedRef = useRef(false);
  const isAnalyzingRef = useRef(false);
  const isCapturingRef = useRef(false);
  const lastScanSourceRef = useRef<'auto' | 'manual'>('manual');
  const lastScanDiffFrameRef = useRef<Uint8ClampedArray | null>(null);
  const acceptedResultTsRef = useRef<number | null>(null);
  const autoScanGuardRef = useRef<AutoScanGuardState>(
    createInitialAutoScanGuardState()
  );
  const postAcceptGuardRef = useRef<PostAcceptGuardState>(
    createInactivePostAcceptGuard()
  );
  const driftNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (driftNoticeTimerRef.current !== null) {
        window.clearTimeout(driftNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (selectedBookingId && !undoStack.some((u) => u.id === selectedBookingId)) {
      setSelectedBookingId(null);
      setRerollState(null);
      setRerollError(null);
    }
  }, [selectedBookingId, undoStack]);

  useEffect(() => {
    if (!scanResult) {
      setIsHeroOverlayActive(false);
      return;
    }
    setIsHeroOverlayActive(true);
    const timer = window.setTimeout(() => {
      setIsHeroOverlayActive(false);
    }, SPOTLIGHT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [scanResult?.timestamp]);

  const activeSets = [...sets]
    .filter((s) => s.active)
    .sort((a, b) => a.priority - b.priority);

  // Restore saved calibrated empty table background on mount (while keeping Auto-Scan OFF)
  useEffect(() => {
    const savedBg = loadCalibratedTableBackground();
    if (!savedBg || bgFrameRef.current) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || bgFrameRef.current) return;
      const canvas = document.createElement('canvas');
      canvas.width = DIFF_W;
      canvas.height = DIFF_H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, DIFF_W, DIFF_H);
      const data = ctx.getImageData(0, 0, DIFF_W, DIFF_H).data;
      bgFrameRef.current = new Uint8ClampedArray(data);
      setHasBackground(true);
      setBgPreviewUrl(savedBg);
    };
    img.src = savedBg;

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list.filter((d) => d.kind === 'videoinput');
      setDevices(videoInputs);

      const resolved = resolvePreferredCameraDeviceId({
        savedDeviceId: selectedDeviceId,
        savedDeviceLabel: selectedDeviceLabel,
        devices: videoInputs.map((d) => ({
          deviceId: d.deviceId,
          label: d.label,
        })),
      });

      if (resolved.deviceId && resolved.deviceId !== selectedDeviceId) {
        setSelectedDeviceId(resolved.deviceId);
        const match = videoInputs.find((d) => d.deviceId === resolved.deviceId);
        const nextLabel = match?.label || '';
        if (nextLabel) setSelectedDeviceLabel(nextLabel);
        saveCameraPreferences({
          selectedDeviceId: resolved.deviceId,
          selectedDeviceLabel: nextLabel || selectedDeviceLabel,
          preferEnvironment,
        });
      } else if (resolved.matchedSaved && resolved.hasPermissions) {
        const match = videoInputs.find((d) => d.deviceId === resolved.deviceId);
        if (match?.label && match.label !== selectedDeviceLabel) {
          setSelectedDeviceLabel(match.label);
          saveCameraPreferences({
            selectedDeviceId: resolved.deviceId,
            selectedDeviceLabel: match.label,
            preferEnvironment,
          });
        }
      }
    } catch {
      // Ignore enumerate failure before permission
    }
  }, [preferEnvironment, selectedDeviceId, selectedDeviceLabel]);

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
    postAcceptGuardRef.current = createInactivePostAcceptGuard();
    setWaitingForBrickRemoval(false);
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
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        } catch (primaryErr) {
          // If a saved deviceId was unplugged/invalid, fall back cleanly to facingMode
          const errName =
            primaryErr instanceof DOMException
              ? primaryErr.name
              : primaryErr && typeof primaryErr === 'object' && 'name' in primaryErr
                ? String((primaryErr as { name: unknown }).name)
                : '';
          if (
            devId &&
            (errName === 'OverconstrainedError' || errName === 'NotFoundError')
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: useEnv ? { ideal: 'environment' } : 'user',
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
              audio: false,
            });
            setSelectedDeviceId('');
            setSelectedDeviceLabel('');
            saveCameraPreferences({
              selectedDeviceId: '',
              selectedDeviceLabel: '',
              preferEnvironment: useEnv,
            });
          } else {
            throw primaryErr;
          }
        }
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
      if (candidates.length === 0 || candidates[0].remaining_qty <= 0) {
        speakText('Überschuss-Haufen');
        return;
      }
      const top = candidates[0];
      speakText(`Haufen ${top.set_priority}, ${top.part.color_name}`);
    },
    [settings.speechEnabled]
  );

  const applyCalibratedFrame = useCallback(
    (
      imgData: ImageData,
      canvas: HTMLCanvasElement,
      reason: 'manual' | 'auto_slip'
    ) => {
      bgFrameRef.current = new Uint8ClampedArray(imgData.data);
      prevFrameRef.current = new Uint8ClampedArray(imgData.data);
      setMotionDiff(0);
      setHasBackground(true);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      setBgPreviewUrl(dataUrl);
      saveCalibratedTableBackground(dataUrl);
      setObjectDiff(0);

      if (driftNoticeTimerRef.current !== null) {
        window.clearTimeout(driftNoticeTimerRef.current);
        driftNoticeTimerRef.current = null;
      }

      if (reason === 'auto_slip') {
        setDriftStatusHint('slip_recalibrated');
        driftNoticeTimerRef.current = window.setTimeout(() => {
          setDriftStatusHint((cur) =>
            cur === 'slip_recalibrated' ? 'idle' : cur
          );
          driftNoticeTimerRef.current = null;
        }, AUTO_SCAN_COOLDOWN_MS + 1500);
      } else {
        setDriftStatusHint('idle');
      }
    },
    []
  );

  const recalibrateFromCurrentVideo = useCallback(
    (reason: 'manual' | 'auto_slip') => {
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
      applyCalibratedFrame(imgData, canvas, reason);
    },
    [applyCalibratedFrame]
  );

  const triggerAutoSlipRecovery = useCallback(() => {
    recalibrateFromCurrentVideo('auto_slip');
    setScanResult(null);
    setScanError(null);
    isLockedRef.current = false;
    postAcceptGuardRef.current = createInactivePostAcceptGuard();
    setWaitingForBrickRemoval(false);
    setAutoScanCooldownSec(Math.ceil(AUTO_SCAN_COOLDOWN_MS / 1000));
    setScannerStatus(cameraActive ? 'ready' : 'idle');
  }, [cameraActive, recalibrateFromCurrentVideo]);

  const runRecognitionOnBlob = useCallback(
    async (
      blob: Blob,
      previewDataUrl: string,
      precomputedColor?: RgbColor | null,
      source: 'auto' | 'manual' = 'manual'
    ) => {
      if (isAnalyzingRef.current) return;
      isAnalyzingRef.current = true;
      isLockedRef.current = true;
      lastScanSourceRef.current = source;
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
          const guardEval = recordAutoScanOutcome(autoScanGuardRef.current, {
            source,
            outcome: 'unaccepted',
            nowMs: Date.now(),
          });
          autoScanGuardRef.current = guardEval.nextState;

          if (guardEval.shouldRecalibrateAndPause) {
            triggerAutoSlipRecovery();
            return;
          }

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
          detectedColor,
          { includeCompleted: true }
        );

        const topCandidate = matched.candidates[0];
        const result: ScanMatchResult = {
          topItems: matched.topItems,
          activeDesignId: matched.activeDesignId,
          candidates: matched.candidates,
          selectedCandidateIndex: 0,
          isSurplus: !topCandidate || topCandidate.remaining_qty <= 0,
          capturedDataUrl: previewDataUrl,
          detectedColorHex: detectedColor ? rgbToHex(detectedColor) : null,
          timestamp: Date.now(),
        };

        setScanResult(result);
        setScannerStatus('confirm');
        announceMatch(matched.candidates);
      } catch (err) {
        const guardEval = recordAutoScanOutcome(autoScanGuardRef.current, {
          source,
          outcome: 'unaccepted',
          nowMs: Date.now(),
        });
        autoScanGuardRef.current = guardEval.nextState;

        if (guardEval.shouldRecalibrateAndPause) {
          triggerAutoSlipRecovery();
          return;
        }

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
    [
      announceMatch,
      cameraActive,
      sets,
      settings.includeSpares,
      settings.useCorsProxyFallback,
      triggerAutoSlipRecovery,
    ]
  );

  const captureFromVideoAndScan = useCallback(
    async (source: 'auto' | 'manual' = 'manual') => {
      if (isCapturingRef.current || isAnalyzingRef.current) return;
      if (
        source === 'auto' &&
        getAutoScanCooldownRemainingMs(autoScanGuardRef.current, Date.now()) > 0
      ) {
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      if (source === 'manual') {
        postAcceptGuardRef.current = createInactivePostAcceptGuard();
        setWaitingForBrickRemoval(false);
      }

      isCapturingRef.current = true;
      try {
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
        const diffCtx = diffCanvas.getContext('2d', {
          willReadFrequently: true,
        });
        if (diffCtx) {
          diffCtx.drawImage(video, 0, 0, DIFF_W, DIFF_H);
          const frameBytes = diffCtx.getImageData(0, 0, DIFF_W, DIFF_H).data;
          lastScanDiffFrameRef.current = new Uint8ClampedArray(frameBytes);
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

        await runRecognitionOnBlob(blob, dataUrl, detectedColor, source);
      } finally {
        isCapturingRef.current = false;
      }
    },
    [runRecognitionOnBlob]
  );

  const handleCalibrateBackground = useCallback(() => {
    autoScanGuardRef.current = createInitialAutoScanGuardState();
    postAcceptGuardRef.current = createInactivePostAcceptGuard();
    setWaitingForBrickRemoval(false);
    setAutoScanCooldownSec(0);
    recalibrateFromCurrentVideo('manual');
  }, [recalibrateFromCurrentVideo]);

  // 300ms Two-Stage Motion, Post-Accept Guard & Background Subtraction Loop
  useEffect(() => {
    if (!cameraActive) {
      autoScanGuardRef.current = createInitialAutoScanGuardState();
      postAcceptGuardRef.current = createInactivePostAcceptGuard();
      setWaitingForBrickRemoval(false);
      setAutoScanCooldownSec(0);
      return;
    }

    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      const cooldownMs = getAutoScanCooldownRemainingMs(
        autoScanGuardRef.current,
        nowMs
      );
      const nextCooldownSec = cooldownMs > 0 ? Math.ceil(cooldownMs / 1000) : 0;
      setAutoScanCooldownSec((cur) =>
        cur === nextCooldownSec ? cur : nextCooldownSec
      );

      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      if (isAnalyzingRef.current || isCapturingRef.current) return;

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
      const currentData = imgData.data;

      const mDiff = prevFrameRef.current
        ? computeFrameDifference(currentData, prevFrameRef.current)
        : 0;
      const oDiff = bgFrameRef.current
        ? computeFrameDifference(currentData, bgFrameRef.current)
        : 0;

      prevFrameRef.current = new Uint8ClampedArray(currentData);
      setMotionDiff(mDiff);
      setObjectDiff(oDiff);

      // Wait out any camera-slip recalibration cooldown before auto-triggering
      if (cooldownMs > 0) {
        setScannerStatus(isLockedRef.current ? 'confirm' : 'ready');
        return;
      }

      // Check post-accept guard so the just-accepted brick cannot be immediately re-scanned
      // while it is still lying at a similar spot on the table
      let isPostAcceptBlocked = false;
      if (postAcceptGuardRef.current.active) {
        const diffVsAccepted = postAcceptGuardRef.current.acceptedFrame
          ? computeFrameDifference(
              currentData,
              postAcceptGuardRef.current.acceptedFrame
            )
          : 0;
        const postEval = evaluatePostAcceptGuard(postAcceptGuardRef.current, {
          motionDiff: mDiff,
          objectDiff: oDiff,
          diffVsAccepted,
          motionThreshold: settings.motionThreshold,
          objectThreshold: settings.objectThreshold,
          nowMs,
        });
        postAcceptGuardRef.current = postEval.nextState;
        isPostAcceptBlocked = postEval.isBlocked;
        setWaitingForBrickRemoval((cur) =>
          cur === postEval.isBlocked ? cur : postEval.isBlocked
        );
      } else {
        setWaitingForBrickRemoval((cur) => (cur ? false : cur));
      }

      if (isLockedRef.current) {
        setScannerStatus('confirm');
        return;
      }

      if (isPostAcceptBlocked) {
        setScannerStatus('ready');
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
        captureFromVideoAndScan('auto');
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
    const hadResult = Boolean(scanResult);
    setScanResult(null);
    setScanError(null);
    if (!cameraActive) {
      setTestPreviewUrl(null);
    }
    isLockedRef.current = false;
    setScannerStatus(cameraActive ? 'ready' : 'idle');

    // If user repeatedly retries false detections triggered by Auto-Scan, also protect against camera slip
    if (hadResult && lastScanSourceRef.current === 'auto') {
      const guardEval = recordAutoScanOutcome(autoScanGuardRef.current, {
        source: 'auto',
        outcome: 'unaccepted',
        nowMs: Date.now(),
      });
      autoScanGuardRef.current = guardEval.nextState;
      if (guardEval.shouldRecalibrateAndPause) {
        triggerAutoSlipRecovery();
      }
    }
  }, [cameraActive, scanResult, triggerAutoSlipRecovery]);

  const handleAcceptCurrent = useCallback(() => {
    if (!scanResult || scanResult.candidates.length === 0) return;
    if (acceptedResultTsRef.current === scanResult.timestamp) return;

    const candidate =
      scanResult.candidates[scanResult.selectedCandidateIndex] ||
      scanResult.candidates[0];
    if (!candidate || candidate.remaining_qty <= 0) return;
    acceptedResultTsRef.current = scanResult.timestamp;

    onAcceptMatch(candidate, {
      topItems: scanResult.topItems,
      activeDesignId: scanResult.activeDesignId,
      capturedDataUrl: scanResult.capturedDataUrl,
      detectedColorHex: scanResult.detectedColorHex,
    });
    autoScanGuardRef.current = recordAutoScanOutcome(autoScanGuardRef.current, {
      source: lastScanSourceRef.current,
      outcome: 'accepted',
      nowMs: Date.now(),
    }).nextState;

    if (cameraActive) {
      postAcceptGuardRef.current = createActivePostAcceptGuard(
        lastScanDiffFrameRef.current || prevFrameRef.current,
        Date.now()
      );
      setWaitingForBrickRemoval(true);
    }

    setScanResult(null);
    setScanError(null);
    isLockedRef.current = false;
    setScannerStatus(cameraActive ? 'ready' : 'idle');
  }, [cameraActive, onAcceptMatch, scanResult]);

  const handleDismissSurplus = useCallback(() => {
    if (!scanResult) return;
    const current =
      scanResult.candidates.length > 0
        ? scanResult.candidates[scanResult.selectedCandidateIndex] ||
          scanResult.candidates[0]
        : null;
    if (current && current.remaining_qty > 0) return;

    autoScanGuardRef.current = recordAutoScanOutcome(autoScanGuardRef.current, {
      source: lastScanSourceRef.current,
      outcome: 'accepted',
      nowMs: Date.now(),
    }).nextState;

    if (cameraActive) {
      postAcceptGuardRef.current = createActivePostAcceptGuard(
        lastScanDiffFrameRef.current || prevFrameRef.current,
        Date.now()
      );
      setWaitingForBrickRemoval(true);
    }

    setScanResult(null);
    setScanError(null);
    isLockedRef.current = false;
    setScannerStatus(cameraActive ? 'ready' : 'idle');
  }, [cameraActive, scanResult]);

  // Keyboard shortcuts: Enter/Space = Accept (Space also continues on surplus pile),
  // Space in standard ready mode = Manual Scan, Space on scan error = Retry,
  // Arrow keys = cycle color candidates, Escape/R = Retry, Ctrl+Z = Undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;

      const tag = (document.activeElement?.tagName || '').toUpperCase();
      const isFormInput =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      const activeCandidate =
        scanResult && scanResult.candidates.length > 0
          ? scanResult.candidates[scanResult.selectedCandidateIndex] ||
            scanResult.candidates[0]
          : null;
      const isSelectedSurplus = Boolean(
        scanResult && (!activeCandidate || activeCandidate.remaining_qty <= 0)
      );

      const action = resolveScannerShortcut({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        repeat: e.repeat,
        isFormInput,
        hasScanResult: Boolean(scanResult),
        candidateCount: scanResult?.candidates.length ?? 0,
        hasScanError: Boolean(scanError),
        hasUndoHistory: undoStack.length > 0,
        canManualScan:
          cameraActive &&
          scannerStatus !== 'analyzing' &&
          !isAnalyzingRef.current &&
          !waitingForBrickRemoval,
        isRerollOpen: Boolean(rerollState),
        isSelectedSurplus,
      });

      if (
        action.type === 'none' &&
        waitingForBrickRemoval &&
        e.key === ' ' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isFormInput &&
        !rerollState
      ) {
        e.preventDefault();
        return;
      }

      if (action.type === 'none') return;

      e.preventDefault();

      if (action.type === 'undo') {
        onUndoLast();
      } else if (action.type === 'accept') {
        handleAcceptCurrent();
      } else if (action.type === 'dismiss_surplus') {
        handleDismissSurplus();
      } else if (action.type === 'retry') {
        handleRetryScan();
      } else if (action.type === 'scan') {
        captureFromVideoAndScan('manual');
      } else if (action.type === 'cycle_candidate' && scanResult) {
        const nextIndex = getNextCandidateIndex(
          scanResult.selectedCandidateIndex,
          scanResult.candidates.length,
          action.delta
        );
        const nextCandidate = scanResult.candidates[nextIndex];
        setScanResult({
          ...scanResult,
          selectedCandidateIndex: nextIndex,
          isSurplus: !nextCandidate || nextCandidate.remaining_qty <= 0,
        });
        if (settings.speechEnabled && nextCandidate) {
          if (nextCandidate.remaining_qty <= 0) {
            speakText(`${nextCandidate.part.color_name}, Überschuss-Haufen`);
          } else {
            speakText(
              `Haufen ${nextCandidate.set_priority}, ${nextCandidate.part.color_name}`
            );
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cameraActive,
    captureFromVideoAndScan,
    handleAcceptCurrent,
    handleDismissSurplus,
    handleRetryScan,
    onUndoLast,
    rerollState,
    scanError,
    scanResult,
    scannerStatus,
    settings.speechEnabled,
    undoStack.length,
    waitingForBrickRemoval,
  ]);

  const handleSwitchDesignId = (item: BrickognizeItem) => {
    if (!scanResult) return;
    const detectedColor = parseHexRgb(scanResult.detectedColorHex);
    const rematched = matchBrickognizeItems(
      scanResult.topItems,
      sets,
      settings.includeSpares,
      item.id,
      detectedColor,
      { includeCompleted: true }
    );
    const topCandidate = rematched.candidates[0];
    setScanResult({
      ...scanResult,
      activeDesignId: rematched.activeDesignId,
      candidates: rematched.candidates,
      selectedCandidateIndex: 0,
      isSurplus: !topCandidate || topCandidate.remaining_qty <= 0,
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

  const buildBookingMatchOptions = useCallback(
    (
      booking: UndoAction,
      overrideTopItems?: BrickognizeItem[],
      preferredDesignId?: string
    ) => {
      const { updatedSets: setsBeforeBooking } = applySetPartAdjustments(sets, [
        { setId: booking.setId, partKey: booking.partKey, delta: -1 },
      ]);
      const baseTopItems: BrickognizeItem[] =
        overrideTopItems && overrideTopItems.length > 0
          ? overrideTopItems
          : booking.scanContext?.topItems && booking.scanContext.topItems.length > 0
            ? booking.scanContext.topItems
            : [
                {
                  id: booking.part_num,
                  name: booking.part_name,
                  img_url: booking.part_img_url ?? null,
                  score: 1,
                },
              ];
      const detectedColor = parseHexRgb(booking.scanContext?.detectedColorHex);
      return matchBrickognizeItems(
        baseTopItems,
        setsBeforeBooking,
        settings.includeSpares,
        preferredDesignId || booking.part_num,
        detectedColor
      );
    },
    [sets, settings.includeSpares]
  );

  const handleSelectBooking = (booking: UndoAction) => {
    if (selectedBookingId === booking.id) {
      setSelectedBookingId(null);
      setRerollState(null);
      setRerollError(null);
      return;
    }
    setSelectedBookingId(booking.id);
    setRerollState(null);
    setRerollError(null);
  };

  const handleStartOrCycleReroll = (booking: UndoAction) => {
    setRerollError(null);
    if (rerollState && rerollState.bookingId === booking.id) {
      if (rerollState.candidates.length > 1) {
        setRerollState({
          ...rerollState,
          selectedCandidateIndex:
            (rerollState.selectedCandidateIndex + 1) %
            rerollState.candidates.length,
        });
      }
      return;
    }

    const matched = buildBookingMatchOptions(booking);
    const currentIdx = matched.candidates.findIndex(
      (c) => c.setId === booking.setId && c.part.key === booking.partKey
    );
    const initialIdx =
      matched.candidates.length > 1 && currentIdx !== -1
        ? (currentIdx + 1) % matched.candidates.length
        : 0;

    setRerollState({
      bookingId: booking.id,
      topItems: matched.topItems,
      activeDesignId: matched.activeDesignId,
      candidates: matched.candidates,
      selectedCandidateIndex: initialIdx,
    });
  };

  const handleSwitchRerollDesignId = (
    booking: UndoAction,
    item: BrickognizeItem
  ) => {
    setRerollError(null);
    const sourceItems =
      rerollState && rerollState.bookingId === booking.id
        ? rerollState.topItems
        : booking.scanContext?.topItems;
    const rematched = buildBookingMatchOptions(booking, sourceItems, item.id);
    setRerollState({
      bookingId: booking.id,
      topItems: rematched.topItems,
      activeDesignId: rematched.activeDesignId,
      candidates: rematched.candidates,
      selectedCandidateIndex: 0,
    });
  };

  const handleRescanBookingPhoto = async (booking: UndoAction) => {
    const dataUrl = booking.scanContext?.capturedDataUrl;
    if (!dataUrl || isRerollingAi) return;
    setIsRerollingAi(true);
    setRerollError(null);
    try {
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const items = await recognizeBrickImage(
        blob,
        settings.useCorsProxyFallback
      );
      if (items.length === 0) {
        setRerollError('Brickognize konnte das Foto nicht neu zuordnen.');
        return;
      }
      const matched = buildBookingMatchOptions(booking, items, items[0].id);
      const currentIdx = matched.candidates.findIndex(
        (c) => c.setId === booking.setId && c.part.key === booking.partKey
      );
      const nextIdx =
        matched.candidates.length > 1 && currentIdx !== -1
          ? (currentIdx + 1) % matched.candidates.length
          : 0;
      setRerollState({
        bookingId: booking.id,
        topItems: matched.topItems,
        activeDesignId: matched.activeDesignId,
        candidates: matched.candidates,
        selectedCandidateIndex: nextIdx,
      });
    } catch (err) {
      setRerollError(
        err instanceof Error ? err.message : 'Fehler beim erneuten KI-Scan.'
      );
    } finally {
      setIsRerollingAi(false);
    }
  };

  const handleConfirmReroll = async (booking: UndoAction) => {
    if (!rerollState || rerollState.bookingId !== booking.id) return;
    const chosen =
      rerollState.candidates[rerollState.selectedCandidateIndex] ||
      rerollState.candidates[0];
    if (!chosen) return;
    if (chosen.setId === booking.setId && chosen.part.key === booking.partKey) {
      setRerollError('Bitte wähle eine andere Farbe oder einen anderen Haufen.');
      return;
    }

    const updatedContext: BookingScanContext | undefined = booking.scanContext
      ? {
          ...booking.scanContext,
          topItems: rerollState.topItems,
          activeDesignId: rerollState.activeDesignId,
        }
      : {
          topItems: rerollState.topItems,
          activeDesignId: rerollState.activeDesignId,
          capturedDataUrl: '',
          detectedColorHex: null,
        };

    await onReassignBooking(booking.id, chosen, updatedContext);
    setRerollState(null);
    setRerollError(null);
  };

  const selectedCandidate =
    scanResult && scanResult.candidates.length > 0
      ? scanResult.candidates[scanResult.selectedCandidateIndex] ||
        scanResult.candidates[0]
      : null;

  const isSelectedCandidateSurplus = Boolean(
    selectedCandidate && selectedCandidate.remaining_qty <= 0
  );
  const isSurplusResult = Boolean(
    scanResult &&
      (scanResult.candidates.length === 0 || isSelectedCandidateSurplus)
  );
  const completedCandidateCount = scanResult
    ? scanResult.candidates.filter((c) => c.remaining_qty <= 0).length
    : 0;

  const frameClass = isSurplusResult
    ? 'border-2 border-rose-500 shadow-[0_0_24px_rgba(244,63,94,0.45)]'
    : scannerStatus === 'ready'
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
      ? waitingForBrickRemoval
        ? 'Stein gebucht · Bitte Teil vom Tisch nehmen'
        : autoScanEnabled
          ? autoScanCooldownSec > 0
            ? `Kamera neu kalibriert · Pause (${autoScanCooldownSec}s)`
            : 'Bereit · Auto-Scan aktiv'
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

  const activeRecognizedItem = scanResult
    ? scanResult.topItems.find((item) => item.id === scanResult.activeDesignId) ||
      scanResult.topItems[0] ||
      null
    : null;

  const surplusPreviewImgSrc =
    selectedCandidate?.part.part_img_url ||
    selectedCandidate?.brickognize_img_url ||
    activeRecognizedItem?.img_url;
  const surplusPreviewAlt =
    selectedCandidate?.part.name ||
    activeRecognizedItem?.name ||
    `Teil ${scanResult?.activeDesignId || ''}`;
  const surplusPreviewColorRgb =
    selectedCandidate?.part.color_rgb ||
    scanResult?.detectedColorHex ||
    '94A3B8';

  const selectedBooking =
    undoStack.find((u) => u.id === selectedBookingId) || null;
  const activeRerollState =
    selectedBooking &&
    rerollState &&
    rerollState.bookingId === selectedBooking.id
      ? rerollState
      : null;
  const selectedRerollCandidate =
    activeRerollState && activeRerollState.candidates.length > 0
      ? activeRerollState.candidates[activeRerollState.selectedCandidateIndex] ||
        activeRerollState.candidates[0]
      : null;

  return (
    <div
      data-testid="scanner-root-grid"
      className={`grid grid-cols-1 lg:grid-cols-12 ${
        isFullscreen
          ? 'gap-4 items-stretch flex-1 min-h-0 h-full'
          : 'gap-6 items-start'
      }`}
    >
      {/* Left 8 columns: Camera Viewport + Controls + Match Result */}
      <div
        className={`lg:col-span-8 ${
          isFullscreen
            ? 'min-h-0 h-full flex flex-col gap-3'
            : 'space-y-5'
        }`}
      >
        {/* Camera Viewport with Dynamic RGB Status Frame */}
        <div
          className={`rounded-2xl bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 ${
            isFullscreen
              ? 'p-3.5 sm:p-4 flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto'
              : 'p-4 space-y-4'
          }`}
        >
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="scanner-fullscreen-btn"
                aria-pressed={isFullscreen}
                onClick={onToggleFullscreen}
                title={
                  isFullscreen
                    ? 'Vollbildmodus beenden'
                    : 'Scanner im Vollbildmodus öffnen'
                }
                className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  isFullscreen
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
                <span>{isFullscreen ? 'Vollbild beenden' : 'Vollbild'}</span>
              </button>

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
            data-testid="scanner-video-frame"
            className={`relative w-full rounded-xl overflow-hidden bg-slate-950 transition-all duration-200 ${
              isFullscreen
                ? scanResult && isHeroOverlayActive
                  ? 'flex-1 min-h-[340px]'
                  : scanResult
                    ? 'min-h-[220px] h-[34vh] shrink-0'
                    : 'flex-1 min-h-[260px]'
                : scanResult && isHeroOverlayActive
                  ? 'min-h-[300px] sm:min-h-[360px]'
                  : scanResult
                    ? 'h-56 sm:h-72'
                    : 'min-h-[220px] sm:aspect-video max-h-[380px]'
            } ${frameClass}`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${
                cameraActive && !(scanResult && isHeroOverlayActive)
                  ? 'block'
                  : 'hidden'
              }`}
            />

            {!cameraActive &&
            !(scanResult && isHeroOverlayActive) &&
            (scanResult?.capturedDataUrl || testPreviewUrl) ? (
              <img
                src={scanResult?.capturedDataUrl || testPreviewUrl || ''}
                alt="Aktuelles Test- oder Scan-Bild"
                className="w-full h-full object-contain bg-slate-900"
              />
            ) : null}

            {!cameraActive &&
            !(scanResult && isHeroOverlayActive) &&
            !scanResult?.capturedDataUrl &&
            !testPreviewUrl ? (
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

            {/* 1.2s Full-Camera-Screen Spotlight Overlay on Fresh Scan */}
            {scanResult && isHeroOverlayActive ? (
              <div
                data-testid="scan-spotlight-overlay"
                onClick={() => setIsHeroOverlayActive(false)}
                className={`relative w-full min-h-[300px] sm:min-h-[360px] p-4 sm:p-7 flex flex-col justify-between gap-4 cursor-pointer select-none ${
                  isFullscreen ? 'h-full' : ''
                } ${
                  !isSurplusResult && selectedCandidate
                    ? 'bg-gradient-to-br from-slate-950 via-[#0E182B] to-slate-950'
                    : 'bg-gradient-to-br from-rose-950 via-[#3b0a17] to-red-950 ring-2 ring-inset ring-rose-500/80'
                }`}
              >
                {!isSurplusResult && selectedCandidate ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-cyan-300">
                      <span>
                        TREFFER · Design-ID {selectedCandidate.part.part_num}
                      </span>
                      <span className="text-slate-300">
                        noch {selectedCandidate.remaining_qty} benötigt
                      </span>
                    </div>

                    <div className="my-auto py-1 flex flex-col sm:flex-row items-center gap-4 sm:gap-7">
                      <div className="shrink-0">
                        <PartImage
                          src={
                            selectedCandidate.part.part_img_url ||
                            selectedCandidate.brickognize_img_url
                          }
                          alt={selectedCandidate.part.name}
                          colorRgb={selectedCandidate.part.color_rgb}
                          size="lg"
                        />
                      </div>

                      <div className="flex-1 min-w-0 w-full text-center sm:text-left space-y-2">
                        <div className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-none">
                          Haufen #{selectedCandidate.set_priority}
                        </div>
                        <div className="font-display text-base sm:text-2xl font-bold text-cyan-200 break-words leading-snug">
                          {selectedCandidate.set_name} [{selectedCandidate.set_num}]
                        </div>
                        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
                          <span
                            className="w-5 h-5 sm:w-7 sm:h-7 rounded-full border-2 border-white/50 shrink-0"
                            style={{
                              backgroundColor: `#${selectedCandidate.part.color_rgb}`,
                            }}
                          />
                          <span className="text-lg sm:text-3xl font-bold text-white">
                            {selectedCandidate.part.color_name}
                          </span>
                          <span className="text-sm sm:text-lg text-slate-300 font-medium">
                            · {selectedCandidate.part.name}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-slate-400">
                      <span>
                        Element-ID {selectedCandidate.part.element_id || '—'}
                      </span>
                      <span>
                        Enter / Leertaste = Annehmen · ←/→ = Farbe · Klick = Details unten
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-rose-200">
                      <span>
                        ÜBERSCHUSS · Design-ID {scanResult.activeDesignId}
                      </span>
                      {activeRecognizedItem ? (
                        <span className="text-rose-200/90">
                          {Math.round(activeRecognizedItem.score * 100)} % Erkennung
                        </span>
                      ) : null}
                    </div>

                    <div className="my-auto py-1 flex flex-col sm:flex-row items-center gap-4 sm:gap-7">
                      <div className="shrink-0 rounded-2xl p-1.5 bg-rose-950/70 ring-2 ring-rose-400/90 shadow-[0_0_20px_rgba(244,63,94,0.45)]">
                        <PartImage
                          key={`spotlight-surplus-${surplusPreviewImgSrc || scanResult.activeDesignId}`}
                          src={surplusPreviewImgSrc}
                          alt={surplusPreviewAlt}
                          colorRgb={surplusPreviewColorRgb}
                          size="lg"
                        />
                      </div>

                      <div className="flex-1 min-w-0 w-full text-center sm:text-left space-y-2">
                        <div className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-none">
                          Überschuss-Haufen
                        </div>
                        {selectedCandidate ? (
                          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
                            <span
                              className="w-5 h-5 sm:w-6 sm:h-6 rounded-full border-2 border-rose-200/70 shrink-0"
                              style={{
                                backgroundColor: `#${selectedCandidate.part.color_rgb}`,
                              }}
                            />
                            <span className="font-display text-base sm:text-2xl font-bold text-rose-100 break-words leading-snug">
                              {selectedCandidate.part.color_name} · {selectedCandidate.part.name}
                            </span>
                          </div>
                        ) : activeRecognizedItem?.name ? (
                          <div className="font-display text-base sm:text-2xl font-bold text-rose-100 break-words leading-snug">
                            {activeRecognizedItem.name}
                          </div>
                        ) : null}
                        <p className="text-sm sm:text-lg text-rose-200">
                          {selectedCandidate ? (
                            <>
                              Alle{' '}
                              <span className="font-mono font-bold text-white">
                                {selectedCandidate.part.needed_qty}
                              </span>{' '}
                              in {selectedCandidate.part.color_name} (Haufen #
                              {selectedCandidate.set_priority}) wurden bereits gefunden.
                            </>
                          ) : (
                            <>
                              Design-ID{' '}
                              <span className="font-mono font-bold text-white">
                                {scanResult.activeDesignId}
                              </span>{' '}
                              wird in keinem aktiven Set mehr benötigt.
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs text-rose-200/80">
                      <span>Erkanntes Teil zum Prüfen</span>
                      <span>
                        {scanResult.candidates.length > 1
                          ? 'Leertaste = Weiter · ←/→ = Farbe · Esc / R = Wiederholen'
                          : 'Leertaste = Weiter · Esc / R = Wiederholen'}
                      </span>
                    </div>
                  </>
                )}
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
            {hasBackground &&
            bgPreviewUrl &&
            !(scanResult && isHeroOverlayActive) ? (
              <div
                data-testid="calibrated-table-badge"
                className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-black/75 border border-white/15 px-2.5 py-1.5 text-[11px] text-white"
              >
                <img
                  src={bgPreviewUrl}
                  alt="Kalibrierter Tisch"
                  className="w-8 h-6 rounded object-cover border border-white/20"
                />
                <span>
                  {waitingForBrickRemoval
                    ? 'Gebuchtes Teil entfernen'
                    : autoScanCooldownSec > 0 || driftStatusHint === 'slip_recalibrated'
                      ? autoScanCooldownSec > 0
                        ? `Tisch neu kalibriert · Pause (${autoScanCooldownSec}s)`
                        : 'Tisch nach Verrutschen neu kalibriert'
                      : 'Tisch kalibriert'}
                </span>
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
              data-testid="scan-error-banner"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-3"
            >
              <span>{scanError}</span>
              <button
                type="button"
                onClick={handleRetryScan}
                className="px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-medium shrink-0"
              >
                Erneut versuchen (Leertaste / Esc / R)
              </button>
            </div>
          ) : null}

          {/* Scan Result & Target Pile Panel (Shown below viewport once 1.2s spotlight finishes) */}
          {scanResult && !isHeroOverlayActive ? (
            <div
              className={
                !isSurplusResult && selectedCandidate
                  ? 'rgb-border-shell'
                  : 'rounded-[16px] p-[2px] bg-gradient-to-br from-rose-500 via-red-600 to-rose-700 shadow-[0_0_24px_rgba(244,63,94,0.35)]'
              }
              data-testid="scan-result-panel"
            >
              <div
                className={`rounded-[14.5px] p-4 sm:p-5 space-y-4 ${
                  !isSurplusResult && selectedCandidate
                    ? 'bg-slate-50 dark:bg-[#0D121D]'
                    : 'bg-rose-50 dark:bg-[#220a11]'
                }`}
              >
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
                {!isSurplusResult && selectedCandidate ? (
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
                    className="rounded-xl border-2 border-rose-500/80 bg-rose-100/90 dark:bg-rose-950/60 p-4 flex flex-col sm:flex-row sm:items-center gap-4"
                  >
                    <div className="shrink-0 mx-auto sm:mx-0 rounded-xl p-1 bg-rose-500/20 ring-2 ring-rose-500/75">
                      <PartImage
                        key={`panel-surplus-${surplusPreviewImgSrc || scanResult.activeDesignId}`}
                        src={surplusPreviewImgSrc}
                        alt={surplusPreviewAlt}
                        colorRgb={surplusPreviewColorRgb}
                        size="lg"
                      />
                    </div>

                    <div className="flex-1 min-w-0 text-center sm:text-left space-y-1.5">
                      <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-rose-800 dark:text-rose-200">
                        Überschuss-Haufen
                      </div>
                      {selectedCandidate ? (
                        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-sm font-semibold text-rose-900 dark:text-rose-100">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-rose-700/40 dark:border-rose-300/40 shrink-0"
                            style={{
                              backgroundColor: `#${selectedCandidate.part.color_rgb}`,
                            }}
                          />
                          <span>
                            {selectedCandidate.part.color_name} · {selectedCandidate.part.name}
                          </span>
                        </div>
                      ) : activeRecognizedItem?.name ? (
                        <div className="text-sm font-semibold text-rose-900 dark:text-rose-100">
                          {activeRecognizedItem.name}
                        </div>
                      ) : null}
                      <p className="text-xs sm:text-sm text-rose-700 dark:text-rose-200/90">
                        {selectedCandidate ? (
                          <>
                            Haufen #{selectedCandidate.set_priority} [{selectedCandidate.set_num}] · Alle{' '}
                            <span className="font-mono font-bold">
                              {selectedCandidate.part.needed_qty}
                            </span>{' '}
                            gefunden (komplett) — nicht mehr benötigt.
                          </>
                        ) : (
                          <>
                            Design-ID{' '}
                            <span className="font-mono font-bold">
                              {scanResult.activeDesignId}
                            </span>{' '}
                            wird in keinem aktiven Set mehr benötigt.
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )}

                {/* Color / Set Candidates (includes completed colors marked red so users can always switch) */}
                {scanResult.candidates.length > 1 || isSelectedCandidateSurplus ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium">
                        {completedCandidateCount > 0
                          ? `Farb- & Set-Kandidaten (${scanResult.candidates.length} · ${completedCandidateCount} komplett)`
                          : `Passende offene Farb- & Set-Kandidaten (${scanResult.candidates.length})`}
                      </span>
                      <span
                        data-testid="detected-color-hint"
                        className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300"
                      >
                        {scanResult.detectedColorHex ? (
                          <span
                            className="w-3 h-3 rounded-full border border-black/25 dark:border-white/30"
                            style={{ backgroundColor: `#${scanResult.detectedColorHex}` }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span>
                          {completedCandidateCount > 0
                            ? 'Komplette Farben beim Raten ausgeschlossen · ←/→ zum Wechseln'
                            : scanResult.detectedColorHex
                              ? 'Farbvorschlag vorausgewählt · Pfeiltasten (←/→) für nächste Farbe'
                              : 'Pfeiltasten (←/→) zum Wechseln'}
                        </span>
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {scanResult.candidates.map((cand, idx) => {
                        const isSel = idx === scanResult.selectedCandidateIndex;
                        const isComplete = cand.remaining_qty <= 0;
                        const isGuessedTop =
                          idx === 0 &&
                          Boolean(scanResult.detectedColorHex) &&
                          !isComplete;
                        return (
                          <button
                            key={`${cand.setId}__${cand.part.key}`}
                            type="button"
                            data-testid={`candidate-card-${cand.set_num}-${cand.part.color_name}`}
                            data-complete={isComplete ? 'true' : 'false'}
                            onClick={() => {
                              setScanResult({
                                ...scanResult,
                                selectedCandidateIndex: idx,
                                isSurplus: isComplete,
                              });
                              if (settings.speechEnabled) {
                                if (isComplete) {
                                  speakText(
                                    `${cand.part.color_name}, Überschuss-Haufen`
                                  );
                                } else {
                                  speakText(
                                    `Haufen ${cand.set_priority}, ${cand.part.color_name}`
                                  );
                                }
                              }
                            }}
                            className={`text-left rounded-xl border p-2.5 transition-all flex items-center gap-2.5 ${
                              isComplete
                                ? isSel
                                  ? 'border-rose-500 bg-rose-500/20 dark:bg-rose-950/75 ring-2 ring-rose-500/75'
                                  : 'border-rose-400/80 dark:border-rose-700/80 bg-rose-50/85 dark:bg-rose-950/40 hover:border-rose-500'
                                : isSel
                                  ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/40'
                                  : 'border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/40 hover:border-slate-400'
                            }`}
                          >
                            <span
                              className={`w-5 h-5 rounded-full shrink-0 ${
                                isComplete
                                  ? 'ring-2 ring-rose-500/80 border border-rose-200 dark:border-rose-900'
                                  : 'border border-black/20 dark:border-white/25'
                              }`}
                              style={{ backgroundColor: `#${cand.part.color_rgb}` }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1.5">
                                <span
                                  className={`text-xs font-semibold truncate ${
                                    isComplete
                                      ? 'text-rose-800 dark:text-rose-200'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {cand.part.color_name}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold shrink-0 ${
                                    isComplete
                                      ? 'text-rose-600 dark:text-rose-400 font-bold'
                                      : isGuessedTop
                                        ? 'text-cyan-600 dark:text-cyan-400'
                                        : 'text-slate-400 dark:text-slate-500 font-mono'
                                  }`}
                                >
                                  {isComplete
                                    ? 'Überschuss'
                                    : isGuessedTop
                                      ? '#1 · Vorschlag'
                                      : `#${idx + 1}`}
                                </span>
                              </div>
                              <div
                                className={`text-[11px] font-mono truncate ${
                                  isComplete
                                    ? 'text-rose-700/90 dark:text-rose-300/90'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {isComplete
                                  ? `Haufen #${cand.set_priority} · 0 offen`
                                  : `Haufen #${cand.set_priority} · ${cand.remaining_qty} offen`}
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
                  {!isSurplusResult && selectedCandidate ? (
                    <button
                      type="button"
                      onClick={handleAcceptCurrent}
                      className="flex-1 min-w-[200px] min-h-[46px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Check className="w-5 h-5" />
                      <span>Annehmen (Enter / Leertaste)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="dismiss-surplus-btn"
                      onClick={handleDismissSurplus}
                      className="flex-1 min-w-[200px] min-h-[46px] px-5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-display font-bold text-sm sm:text-base inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <Check className="w-5 h-5" />
                      <span>Weiter · Überschuss (Leertaste)</span>
                    </button>
                  )}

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
              data-testid="auto-scan-toggle-btn"
              onClick={() => setAutoScanEnabled((prev) => !prev)}
              disabled={!cameraActive || !hasBackground}
              className={`min-h-[42px] px-3.5 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40 transition-colors ${
                autoScanEnabled && autoScanCooldownSec > 0
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : autoScanEnabled
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
              }`}
            >
              <span>
                {autoScanEnabled && autoScanCooldownSec > 0
                  ? `Auto-Scan: Pause (${autoScanCooldownSec}s)`
                  : `Auto-Scan: ${autoScanEnabled ? 'Ein' : 'Aus'}`}
              </span>
            </button>

            <button
              type="button"
              data-testid="manual-scan-btn"
              onClick={() => captureFromVideoAndScan('manual')}
              disabled={!cameraActive || scannerStatus === 'analyzing'}
              className="min-h-[42px] px-4 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-40 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Scan className="w-4 h-4" />
              <span>Jetzt scannen (Leertaste)</span>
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
                    const chosen = devices.find((d) => d.deviceId === id);
                    const label = chosen?.label || '';
                    setSelectedDeviceId(id);
                    setSelectedDeviceLabel(label);
                    saveCameraPreferences({
                      selectedDeviceId: id,
                      selectedDeviceLabel: label,
                      preferEnvironment,
                    });
                    if (cameraActive) startCamera(id);
                  }}
                  className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-slate-800 dark:text-slate-100"
                >
                  {devices.length === 0 ? (
                    <option value={selectedDeviceId}>
                      {selectedDeviceLabel || 'Standard-Kamera'}
                    </option>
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
                  data-testid="prefer-environment-btn"
                  aria-pressed={preferEnvironment}
                  onClick={() => {
                    const next = !preferEnvironment;
                    setPreferEnvironment(next);
                    setSelectedDeviceId('');
                    setSelectedDeviceLabel('');
                    saveCameraPreferences({
                      selectedDeviceId: '',
                      selectedDeviceLabel: '',
                      preferEnvironment: next,
                    });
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
              <p
                data-testid="auto-drift-hint"
                className="text-[11px] text-slate-500 dark:text-slate-400"
              >
                {waitingForBrickRemoval
                  ? 'Nächster Scan pausiert, bis das gerade angenommene Teil vom Tisch genommen wird.'
                  : autoScanCooldownSec > 0 || driftStatusHint === 'slip_recalibrated'
                    ? autoScanCooldownSec > 0
                      ? `Mehrfache schnelle Fehlscans erkannt (z. B. Kamera verrutscht) — Tisch neu kalibriert, ${autoScanCooldownSec}s Pause bis zum nächsten Auto-Scan.`
                      : 'Kamera verrutscht erkannt — Tisch wurde automatisch neu kalibriert.'
                    : 'Auto-Nachkalibrierung: Kalibriert den Tisch nur nach mehreren schnellen Fehlscans automatisch neu (5s Pause).'}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Right 4 columns: Live Mini Set Progress + Recent Bookings */}
      <aside
        className={`lg:col-span-4 ${
          isFullscreen
            ? 'min-h-0 h-full flex flex-col gap-4'
            : 'space-y-5'
        }`}
      >
        <div
          className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 flex flex-col ${
            isFullscreen ? 'gap-3 shrink-0 max-h-[45%] min-h-0' : 'space-y-3.5'
          }`}
        >
          <div className="flex items-center justify-between shrink-0">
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
            <div className={isFullscreen ? 'space-y-3 overflow-y-auto min-h-0 pr-0.5' : 'space-y-3'}>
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

        {/* Recent Bookings + Clickable Booking Detail Info Panel Below */}
        <div
          className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] p-4 sm:p-5 space-y-3 ${
            isFullscreen ? 'flex-1 min-h-0 flex flex-col overflow-y-auto' : ''
          }`}
        >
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
                <span>Letzte rückgängig</span>
              </button>
            ) : null}
          </div>

          {undoStack.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Noch keine Steine in dieser Sitzung eingebucht.
            </p>
          ) : (
            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Buchung anklicken für Teil-Details, Reroll oder gezieltes Rückgängig.
              </p>
              <ul className="space-y-1.5">
                {undoStack.slice(0, 8).map((entry) => {
                  const isSelected = selectedBooking?.id === entry.id;
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        data-testid={`booking-item-${entry.id}`}
                        onClick={() => handleSelectBooking(entry)}
                        aria-pressed={isSelected}
                        className={`w-full text-left flex items-center gap-2.5 text-xs rounded-xl border px-2.5 py-2 transition-colors ${
                          isSelected
                            ? 'border-cyan-500 bg-cyan-500/10'
                            : 'border-slate-100 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full border border-black/20 dark:border-white/25 shrink-0"
                          style={{ backgroundColor: `#${entry.color_rgb}` }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                            {entry.part_name} ({entry.color_name})
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            +1 → Haufen #{entry.set_priority} [{entry.set_num}]
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Selected Booking Info Field (Shown directly below Letzte Buchungen) */}
          {selectedBooking ? (
            <div
              data-testid="booking-detail-panel"
              className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-display font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                  Ausgewählte Buchung · Infofeld
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBookingId(null);
                    setRerollState(null);
                    setRerollError(null);
                  }}
                  aria-label="Buchungs-Infofeld schließen"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/10 via-blue-500/5 to-transparent p-3 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="shrink-0">
                    <PartImage
                      src={selectedBooking.part_img_url}
                      alt={selectedBooking.part_name}
                      colorRgb={selectedBooking.color_rgb}
                      size="md"
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div
                      data-testid="booking-detail-pile"
                      className="font-display text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-snug break-words"
                    >
                      Haufen #{selectedBooking.set_priority}:{' '}
                      {selectedBooking.set_name} [{selectedBooking.set_num}]
                    </div>
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      {selectedBooking.part_name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <span
                          className="w-3 h-3 rounded-full border border-black/25 dark:border-white/30"
                          style={{
                            backgroundColor: `#${selectedBooking.color_rgb}`,
                          }}
                        />
                        <span>{selectedBooking.color_name}</span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        Design {selectedBooking.part_num}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        Elem {selectedBooking.element_id || '—'}
                      </span>
                    </div>
                  </div>
                </div>

                {selectedBooking.scanContext?.capturedDataUrl ? (
                  <div className="flex items-center gap-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/60">
                    <img
                      src={selectedBooking.scanContext.capturedDataUrl}
                      alt="Scan-Foto dieser Buchung"
                      className="w-12 h-9 rounded-md object-cover border border-slate-300 dark:border-slate-700 shrink-0"
                    />
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Gespeichertes Scan-Foto
                    </span>
                  </div>
                ) : null}
              </div>

              {/* Action buttons for this specific booking */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="booking-reroll-btn"
                  onClick={() => handleStartOrCycleReroll(selectedBooking)}
                  className="flex-1 min-h-[38px] px-3 rounded-lg border border-cyan-500/50 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Rerollen</span>
                </button>
                <button
                  type="button"
                  data-testid="booking-undo-btn"
                  onClick={() => {
                    onUndoBooking(selectedBooking.id);
                    setSelectedBookingId(null);
                    setRerollState(null);
                    setRerollError(null);
                  }}
                  className="flex-1 min-h-[38px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Dieses Teil rückgängig</span>
                </button>
              </div>

              {/* Inline Reroll / Reassignment Panel */}
              {activeRerollState ? (
                <div
                  data-testid="booking-reroll-panel"
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-3 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Neuen Treffer wählen / umbuchen
                    </span>
                    {selectedBooking.scanContext?.capturedDataUrl ? (
                      <button
                        type="button"
                        onClick={() => handleRescanBookingPhoto(selectedBooking)}
                        disabled={isRerollingAi}
                        className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${isRerollingAi ? 'animate-spin' : ''}`}
                        />
                        <span>KI neu scannen</span>
                      </button>
                    ) : null}
                  </div>

                  {activeRerollState.topItems.length > 1 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activeRerollState.topItems.map((item, idx) => {
                        const isMoldActive =
                          item.id === activeRerollState.activeDesignId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() =>
                              handleSwitchRerollDesignId(selectedBooking, item)
                            }
                            className={`px-2 py-1 rounded-md border text-[11px] font-mono transition-colors ${
                              isMoldActive
                                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-bold'
                                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            #{idx + 1} {item.id}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {activeRerollState.candidates.length === 0 ? (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Keine passenden offenen Teile für Design-ID{' '}
                      <span className="font-mono font-semibold">
                        {activeRerollState.activeDesignId}
                      </span>{' '}
                      gefunden.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {activeRerollState.candidates.map((cand, idx) => {
                        const isChosen =
                          idx === activeRerollState.selectedCandidateIndex;
                        const isCurrent =
                          cand.setId === selectedBooking.setId &&
                          cand.part.key === selectedBooking.partKey;
                        return (
                          <button
                            key={`${cand.setId}__${cand.part.key}`}
                            type="button"
                            data-testid={`reroll-candidate-${cand.set_num}-${cand.part.color_name}`}
                            onClick={() => {
                              setRerollError(null);
                              setRerollState({
                                ...activeRerollState,
                                selectedCandidateIndex: idx,
                              });
                            }}
                            className={`w-full text-left rounded-lg border px-2.5 py-2 text-xs flex items-center gap-2 transition-colors ${
                              isChosen
                                ? 'border-cyan-500 bg-cyan-500/15'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                            }`}
                          >
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-black/20 dark:border-white/25 shrink-0"
                              style={{
                                backgroundColor: `#${cand.part.color_rgb}`,
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900 dark:text-white truncate">
                                {cand.part.color_name}
                                {isCurrent ? ' (Aktuell)' : ''}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                                Haufen #{cand.set_priority} [{cand.set_num}] ·{' '}
                                {cand.remaining_qty} offen
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {rerollError ? (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">
                      {rerollError}
                    </p>
                  ) : null}

                  {selectedRerollCandidate ? (
                    <button
                      type="button"
                      data-testid="booking-reassign-confirm-btn"
                      disabled={
                        selectedRerollCandidate.setId === selectedBooking.setId &&
                        selectedRerollCandidate.part.key ===
                          selectedBooking.partKey
                      }
                      onClick={() => handleConfirmReroll(selectedBooking)}
                      className="w-full min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        Auf Haufen #{selectedRerollCandidate.set_priority} (
                        {selectedRerollCandidate.part.color_name}) umbuchen
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
};
