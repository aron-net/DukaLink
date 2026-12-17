import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Film,
  Hash,
  Mic,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  Video,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { MerchantProfile, Product } from '../types';
import {
  buildProductCaptionKit,
  buildProductVoiceoverScript,
  sanitizeSpokenScript,
  VOICE_TONE_PRESETS,
  VoiceToneId,
} from '../utils/productClipKit';
import { formatUgx } from '../utils/format';

export interface VoiceoverApiResponse {
  audioBase64: string;
  mimeType: string;
  mode: 'gemini' | 'sandbox';
  modelUsed: string;
  notice?: string;
}

export interface MarketingVariation {
  label: string;
  hook: string;
  caption: string;
  pinnedComment: string;
  voiceoverScript: string;
  hashtags: string[];
}

export interface MarketingCopyApiResponse {
  description: string;
  variations: MarketingVariation[];
  mode: 'gemini' | 'fallback';
  modelUsed: string;
  productUrl?: string;
}

interface ProductClipDownloaderProps {
  merchant: MerchantProfile;
  products: Product[];
  initialProductId?: string | null;
  onGenerateVoiceover: (payload: {
    script: string;
    toneId: VoiceToneId;
    voice: string;
  }) => Promise<VoiceoverApiResponse>;
  onGenerateMarketingCopy?: (payload: {
    productId: string;
    tone?: string;
  }) => Promise<MarketingCopyApiResponse>;
  onApplyProductCopy?: (
    productId: string,
    patch: { description?: string; tiktokVideoTitle?: string }
  ) => Promise<void>;
  onClose: () => void;
}

const CLIP_WIDTH = 540;
const CLIP_HEIGHT = 960;
const CLIP_DURATION_MS = 6000;

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType || 'audio/wav' });
  return URL.createObjectURL(blob);
}

function getSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

export function ProductClipDownloader({
  merchant,
  products,
  initialProductId,
  onGenerateVoiceover,
  onGenerateMarketingCopy,
  onApplyProductCopy,
  onClose,
}: ProductClipDownloaderProps) {
  const [selectedProductId, setSelectedProductId] = useState<string>(
    () => initialProductId || products[0]?.id || ''
  );

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? products[0] ?? null,
    [products, selectedProductId]
  );

  const [toneId, setToneId] = useState<VoiceToneId>('energetic_tiktok');
  const [script, setScript] = useState<string>(() =>
    selectedProduct ? buildProductVoiceoverScript(selectedProduct, merchant) : ''
  );

  // Voiceover generation & playback state
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceResult, setVoiceResult] = useState<VoiceoverApiResponse | null>(null);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);

  // AI Marketing Copy & Variations state
  const [copyLoading, setCopyLoading] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [marketingResult, setMarketingResult] = useState<MarketingCopyApiResponse | null>(null);
  const [selectedVarIdx, setSelectedVarIdx] = useState(0);
  const [savedDescNotice, setSavedDescNotice] = useState(false);

  // Clean Canvas Video Preview & Recording state (supports multi-photo slideshow)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedImagesRef = useRef<HTMLImageElement[]>([]);
  const animStartRef = useRef<number>(performance.now());
  const rafRef = useRef<number | null>(null);

  const [imageReady, setImageReady] = useState(false);
  const [previewSource, setPreviewSource] = useState<'canvas' | 'uploaded_video'>('canvas');
  const [isPlayingTogether, setIsPlayingTogether] = useState(false);
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const [videoError, setVideoError] = useState<string | null>(null);

  // Copy states
  const [copiedKey, setCopiedKey] = useState<
    'caption' | 'comment' | 'link' | 'hashtags' | 'product_url' | null
  >(null);

  const activePreset = useMemo(
    () => VOICE_TONE_PRESETS.find((t) => t.id === toneId) ?? VOICE_TONE_PRESETS[0],
    [toneId]
  );

  const baseCaptionKit = useMemo(() => {
    if (!selectedProduct) return null;
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    return buildProductCaptionKit(selectedProduct, merchant, origin);
  }, [selectedProduct, merchant]);

  const activeVariation = marketingResult?.variations?.[selectedVarIdx] ?? null;

  const displayCaption = activeVariation?.caption || baseCaptionKit?.caption || '';
  const displayPinnedComment =
    activeVariation?.pinnedComment || baseCaptionKit?.pinnedComment || '';
  const displayHashtags =
    activeVariation?.hashtags?.join(' ') ||
    '#DukaLinkUG #KampalaShopping #CashOnDelivery #UgandaTikTokShop';

  const productImages = useMemo(() => {
    if (!selectedProduct) return [];
    const list =
      selectedProduct.images && selectedProduct.images.length > 0
        ? selectedProduct.images
        : [selectedProduct.imageUrl];
    return Array.from(new Set(list.filter(Boolean))).slice(0, 6);
  }, [selectedProduct]);

  // Reset script & previous audio when selected product changes
  useEffect(() => {
    if (!selectedProduct) return;
    setScript(buildProductVoiceoverScript(selectedProduct, merchant));
    setVoiceError(null);
    setVoiceResult(null);
    setMarketingResult(null);
    setCopyError(null);
    setSelectedVarIdx(0);
    setSavedDescNotice(false);
    setPreviewSource('canvas');
    setAudioObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setIsPlayingTogether(false);
    window.speechSynthesis?.cancel();
  }, [selectedProduct?.id, merchant]);

  // Cleanup Blob URL & speech synthesis on unmount
  useEffect(() => {
    return () => {
      if (audioObjectUrl) URL.revokeObjectURL(audioObjectUrl);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      window.speechSynthesis?.cancel();
    };
  }, [audioObjectUrl]);

  // Load all clean product images for 9:16 multi-photo slideshow canvas (zero text/watermarks)
  useEffect(() => {
    if (!selectedProduct || productImages.length === 0) return;
    let active = true;
    setImageReady(false);
    setVideoError(null);

    Promise.all(
      productImages.map(
        (src) =>
          new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            const isSameOrigin =
              src.startsWith('/') ||
              (typeof window !== 'undefined' && src.startsWith(window.location.origin));
            if (!isSameOrigin) {
              img.crossOrigin = 'anonymous';
            }
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = src;
          })
      )
    ).then((imgs) => {
      if (!active) return;
      loadedImagesRef.current = imgs.filter(
        (i): i is HTMLImageElement => Boolean(i && i.naturalWidth > 0)
      );
      setImageReady(true);
      animStartRef.current = performance.now();
    });

    return () => {
      active = false;
    };
  }, [selectedProduct?.id, productImages]);

  // Draw clean 9:16 product studio frames (NO brand logos, watermarks, or promotional text)
  const drawCleanFrame = useCallback((now: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const elapsed = (now - animStartRef.current) % CLIP_DURATION_MS;
    const progress = elapsed / CLIP_DURATION_MS;

    // Clean minimal studio background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, CLIP_HEIGHT);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(0.5, '#1e293b');
    bgGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CLIP_WIDTH, CLIP_HEIGHT);

    // Subtle soft studio glow behind product frame
    const glow = ctx.createRadialGradient(
      CLIP_WIDTH / 2,
      CLIP_HEIGHT * 0.48,
      40,
      CLIP_WIDTH / 2,
      CLIP_HEIGHT * 0.48,
      CLIP_WIDTH * 0.72
    );
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, CLIP_WIDTH, CLIP_HEIGHT);

    const imgs = loadedImagesRef.current;
    if (imgs.length > 0) {
      const slideCount = imgs.length;
      const slideFloat = progress * slideCount;
      const currentIdx = Math.floor(slideFloat) % slideCount;
      const nextIdx = (currentIdx + 1) % slideCount;
      const slideProgress = slideFloat - Math.floor(slideFloat);
      const fadeAlpha =
        slideCount > 1 && slideProgress > 0.8 ? (slideProgress - 0.8) / 0.2 : 0;

      const cardMarginX = 34;
      const cardMarginY = 120;
      const cardW = CLIP_WIDTH - cardMarginX * 2;
      const cardH = CLIP_HEIGHT - cardMarginY * 2;
      const radius = 28;

      const drawPhoto = (img: HTMLImageElement, alpha: number, localProgress: number) => {
        const smoothWave = 0.5 - 0.5 * Math.cos(localProgress * Math.PI * 2);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.roundRect(cardMarginX, cardMarginY, cardW, cardH, radius);
        ctx.clip();

        const baseScale = Math.max(cardW / img.naturalWidth, cardH / img.naturalHeight);
        const zoomScale = baseScale * (1.03 + 0.09 * smoothWave);
        const drawW = img.naturalWidth * zoomScale;
        const drawH = img.naturalHeight * zoomScale;
        const panX = Math.sin(localProgress * Math.PI * 2) * 14;
        const panY = Math.cos(localProgress * Math.PI * 2) * 10;
        const drawX = cardMarginX + (cardW - drawW) / 2 + panX;
        const drawY = cardMarginY + (cardH - drawH) / 2 + panY;

        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.restore();
      };

      drawPhoto(imgs[currentIdx], 1 - fadeAlpha, progress);
      if (fadeAlpha > 0 && nextIdx !== currentIdx) {
        drawPhoto(imgs[nextIdx], fadeAlpha, (progress + 0.15) % 1);
      }
    }
  }, []);

  useEffect(() => {
    let running = true;
    const tick = (now: number) => {
      if (!running) return;
      drawCleanFrame(now);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      running = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [drawCleanFrame, imageReady]);

  const handleGenerateAiCopy = async () => {
    if (!selectedProduct || !onGenerateMarketingCopy) return;
    setCopyError(null);
    setCopyLoading(true);
    try {
      const result = await onGenerateMarketingCopy({
        productId: selectedProduct.id,
        tone: activePreset.label,
      });
      setMarketingResult(result);
      setSelectedVarIdx(0);
      if (result.variations[0]?.voiceoverScript) {
        setScript(sanitizeSpokenScript(result.variations[0].voiceoverScript));
      }
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Could not generate AI marketing copy.');
    } finally {
      setCopyLoading(false);
    }
  };

  const handleSelectVariation = (idx: number) => {
    setSelectedVarIdx(idx);
    const chosen = marketingResult?.variations?.[idx];
    if (chosen?.voiceoverScript) {
      setScript(sanitizeSpokenScript(chosen.voiceoverScript));
    }
  };

  const handleSaveDescription = async () => {
    if (!selectedProduct || !onApplyProductCopy || !marketingResult?.description) return;
    await onApplyProductCopy(selectedProduct.id, {
      description: marketingResult.description,
      tiktokVideoTitle: activeVariation?.hook || selectedProduct.tiktokVideoTitle,
    });
    setSavedDescNotice(true);
    window.setTimeout(() => setSavedDescNotice(false), 2500);
  };

  const handleGenerateVoiceover = async () => {
    setVoiceError(null);
    setVoiceLoading(true);
    setIsPlayingTogether(false);
    window.speechSynthesis?.cancel();

    try {
      const clean = sanitizeSpokenScript(script);
      const res = await onGenerateVoiceover({
        script: clean,
        toneId,
        voice: activePreset.voice,
      });
      const url = base64ToBlobUrl(res.audioBase64, res.mimeType);
      setAudioObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setVoiceResult(res);
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Could not generate AI voiceover audio.'
      );
    } finally {
      setVoiceLoading(false);
    }
  };

  const handleDownloadVoiceover = () => {
    if (!audioObjectUrl || !selectedProduct) return;
    const slug = selectedProduct.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const a = document.createElement('a');
    a.href = audioObjectUrl;
    a.download = `${slug || 'product'}-ai-voiceover.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleStopCombinedPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    window.speechSynthesis?.cancel();
    setIsPlayingTogether(false);
  };

  const handlePlayClipAndVoiceTogether = () => {
    if (isPlayingTogether) {
      handleStopCombinedPreview();
      return;
    }

    animStartRef.current = performance.now();
    setIsPlayingTogether(true);

    if (
      voiceResult?.mode === 'sandbox' &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(sanitizeSpokenScript(script));
      utterance.rate = 1.02;
      utterance.pitch = 1.03;
      utterance.onend = () => setIsPlayingTogether(false);
      utterance.onerror = () => setIsPlayingTogether(false);
      window.speechSynthesis.speak(utterance);
      return;
    }

    if (audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.onended = () => setIsPlayingTogether(false);
      void audioRef.current.play().catch(() => setIsPlayingTogether(false));
    }
  };

  const handleDownloadCleanVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !selectedProduct || isRecordingClip) return;

    const mimeType = getSupportedVideoMimeType();
    if (!mimeType || typeof canvas.captureStream !== 'function') {
      setVideoError(
        'Your current browser does not support MediaRecorder canvas export. Please use Chrome, Edge, or Firefox.'
      );
      return;
    }

    setVideoError(null);
    setIsRecordingClip(true);
    setRecordProgress(5);
    animStartRef.current = performance.now();

    try {
      const stream = canvas.captureStream(30);
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 3_000_000,
      });

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start(200);

      const startedAt = performance.now();
      const progressTimer = window.setInterval(() => {
        const pct = Math.min(
          98,
          Math.round(((performance.now() - startedAt) / CLIP_DURATION_MS) * 100)
        );
        setRecordProgress(pct);
      }, 150);

      await new Promise((r) => window.setTimeout(r, CLIP_DURATION_MS));
      window.clearInterval(progressTimer);
      setRecordProgress(100);
      recorder.stop();
      await stopped;

      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const slug = selectedProduct.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug || 'product'}-clean-clip.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setVideoError(
        err instanceof Error
          ? err.message
          : 'Could not export video clip (check image CORS settings).'
      );
    } finally {
      setIsRecordingClip(false);
      setRecordProgress(0);
    }
  };

  const handleCopy = (
    key: 'caption' | 'comment' | 'link' | 'hashtags' | 'product_url',
    value: string
  ) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  if (!selectedProduct || !baseCaptionKit) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download Product Clip & AI Marketing Studio"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800">
              <Film className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 sm:text-lg">
                AI Product Video, Marketing Copy &amp; Voiceover Studio
              </h2>
              <p className="text-xs text-slate-500">
                Clean 9:16 multi-photo video + Gemini AI voiceover + TikTok, WhatsApp, IG &amp; FB kit
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              handleStopCombinedPreview();
              onClose();
            }}
            aria-label="Close product clip studio"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Studio Body */}
        <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-5 sm:p-6 lg:grid-cols-12">
          {/* Left Column: Clean 9:16 Video Preview & Download */}
          <div className="space-y-4 lg:col-span-5">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Select Product ({productImages.length}{' '}
                {productImages.length === 1 ? 'photo' : 'photos'})
              </label>
              <select
                value={selectedProduct.id}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-700 focus:outline-none"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({formatUgx(p.discountPriceUgx || p.priceUgx)})
                  </option>
                ))}
              </select>
            </div>

            {selectedProduct.videoUrl && (
              <div className="flex gap-1.5 rounded-xl bg-slate-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewSource('canvas')}
                  className={`flex-1 rounded-lg px-2.5 py-1.5 font-semibold ${
                    previewSource === 'canvas'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  9:16 Studio Slideshow
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSource('uploaded_video')}
                  className={`flex-1 rounded-lg px-2.5 py-1.5 font-semibold ${
                    previewSource === 'uploaded_video'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Uploaded Video
                </button>
              </div>
            )}

            {/* Clean 9:16 Canvas Frame (NO logos, watermarks, or text burned in) */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 p-3">
              <div className="mx-auto aspect-[9/16] max-h-[380px] overflow-hidden rounded-xl bg-slate-900">
                {previewSource === 'uploaded_video' && selectedProduct.videoUrl ? (
                  <video
                    controls
                    playsInline
                    src={selectedProduct.videoUrl}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <canvas
                    ref={canvasRef}
                    width={CLIP_WIDTH}
                    height={CLIP_HEIGHT}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
              <p className="mt-2.5 text-center text-[11px] text-slate-300">
                Clean 9:16 product clip — zero logos, watermarks, or burned-in text overlays.
              </p>
            </div>

            {videoError && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{videoError}</span>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={isRecordingClip || !imageReady || previewSource !== 'canvas'}
                onClick={handleDownloadCleanVideo}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>
                  {isRecordingClip
                    ? `Recording Clean Clip (${recordProgress}%)...`
                    : 'Download Clean 9:16 Video Clip (6s)'}
                </span>
              </button>

              {audioObjectUrl && (
                <button
                  type="button"
                  onClick={handlePlayClipAndVoiceTogether}
                  className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition-colors ${
                    isPlayingTogether
                      ? 'border-amber-300 bg-amber-50 text-amber-950'
                      : 'border-emerald-800 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                  }`}
                >
                  {isPlayingTogether ? (
                    <>
                      <Square className="h-4 w-4 fill-current" />
                      <span>Stop Clip + Voice Preview</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      <span>Play Clip + Voice Together</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Direct Shareable Product Page URL */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-950">
                  <Share2 className="h-3.5 w-3.5 text-emerald-800" />
                  Unique Product Order Link
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('product_url', baseCaptionKit.productUrl)}
                  className="font-semibold text-emerald-800 hover:underline"
                >
                  {copiedKey === 'product_url' ? 'Copied!' : 'Copy Link'}
                </button>
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-emerald-900">
                {baseCaptionKit.productUrl}
              </p>
              <p className="mt-1.5 text-[11px] text-slate-600">
                Buyers clicking this link from TikTok, WhatsApp, Instagram, or Facebook go straight
                to this product&apos;s Cash-on-Delivery order page.
              </p>
            </div>
          </div>

          {/* Right Column: AI Marketing Copy Variations + AI Voiceover + Caption Kit */}
          <div className="space-y-5 lg:col-span-7">
            {/* 1. AI Marketing Copy, Hooks & 3 Variations */}
            {onGenerateMarketingCopy && (
              <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wand2 className="h-4 w-4 text-emerald-800" />
                    <h3 className="text-sm font-bold text-slate-900">
                      1. AI Sales Description, Hooks &amp; 3 Campaign Variations
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={copyLoading}
                    onClick={() => void handleGenerateAiCopy()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {copyLoading
                        ? 'Writing Variations...'
                        : marketingResult
                        ? 'Regenerate AI Copy'
                        : 'Generate AI Copy & Variations'}
                    </span>
                  </button>
                </div>

                {copyError && (
                  <p className="mt-2 text-xs text-red-700">{copyError}</p>
                )}

                {marketingResult && (
                  <div className="mt-3 space-y-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">
                          Generated Product Description ({marketingResult.modelUsed})
                        </span>
                        {onApplyProductCopy && (
                          <button
                            type="button"
                            onClick={() => void handleSaveDescription()}
                            className="font-semibold text-emerald-800 hover:underline"
                          >
                            {savedDescNotice ? 'Saved to Product ✓' : 'Apply to Product Page'}
                          </button>
                        )}
                      </div>
                      <p className="mt-1.5 leading-relaxed text-slate-700">
                        {marketingResult.description}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {marketingResult.variations.map((v, idx) => (
                        <button
                          key={v.label}
                          type="button"
                          onClick={() => handleSelectVariation(idx)}
                          className={`rounded-xl border p-2.5 text-left transition-colors ${
                            selectedVarIdx === idx
                              ? 'border-emerald-800 bg-emerald-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <p className="text-[11px] font-bold text-emerald-900">{v.label}</p>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">{v.hook}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* 2. AI Voiceover Studio */}
            <section className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Mic className="h-4 w-4 text-emerald-800" />
                  <h3 className="text-sm font-bold text-slate-900">
                    2. AI Voiceover Script &amp; Tone
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setScript(buildProductVoiceoverScript(selectedProduct, merchant))
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset from Product</span>
                </button>
              </div>

              {/* Tone Selector */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {VOICE_TONE_PRESETS.map((preset) => {
                  const active = preset.id === toneId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setToneId(preset.id)}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-emerald-800 bg-white shadow-xs'
                          : 'border-slate-200 bg-white/60 hover:bg-white'
                      }`}
                    >
                      <p className="text-xs font-bold text-slate-900">{preset.label}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{preset.description}</p>
                    </button>
                  );
                })}
              </div>

              {/* Clean Verbatim Spoken Script */}
              <div className="mt-3">
                <label className="block text-xs font-semibold text-slate-700">
                  Spoken Voiceover Script (Price, Location &amp; Delivery)
                </label>
                <textarea
                  rows={4}
                  value={script}
                  onChange={(e) => setScript(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-900 focus:border-emerald-700 focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Clean spoken words only—tone ({activePreset.voice}) is passed via speech
                  metadata so style cues are never spoken aloud.
                </p>
              </div>

              {voiceError && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{voiceError}</span>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={voiceLoading || sanitizeSpokenScript(script).length < 10}
                  onClick={handleGenerateVoiceover}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-900 disabled:opacity-60"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>
                    {voiceLoading ? 'Generating AI Voiceover...' : 'Generate AI Voiceover'}
                  </span>
                </button>

                {audioObjectUrl && (
                  <button
                    type="button"
                    onClick={handleDownloadVoiceover}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4 text-emerald-800" />
                    <span>Download AI Voiceover (.wav)</span>
                  </button>
                )}
              </div>

              {/* Audio Preview Player */}
              {audioObjectUrl && voiceResult && (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-white p-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                      <Volume2 className="h-4 w-4" />
                      <span>
                        {voiceResult.mode === 'gemini'
                          ? `Gemini AI Voiceover (${voiceResult.modelUsed})`
                          : 'Sandbox Preview Audio'}
                      </span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      Voice: {activePreset.voice}
                    </span>
                  </div>

                  <audio ref={audioRef} controls src={audioObjectUrl} className="w-full" />

                  {voiceResult.notice && (
                    <p className="mt-2 text-[11px] text-amber-800">{voiceResult.notice}</p>
                  )}
                </div>
              )}
            </section>

            {/* 3. Caption, Hashtags & Manual Posting Kit */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  3. Ready-to-Post Caption, Hashtags &amp; Pinned Comment
                </h3>
                <button
                  type="button"
                  onClick={() => handleCopy('link', baseCaptionKit.shortLink)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-900 hover:bg-slate-100"
                >
                  {copiedKey === 'link' ? (
                    <Check className="h-3 w-3 text-emerald-700" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedKey === 'link' ? 'Copied!' : baseCaptionKit.shortLink}</span>
                </button>
              </div>

              <div className="mt-3 space-y-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      TikTok / Instagram / Facebook / WhatsApp Caption
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('caption', displayCaption)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
                    >
                      {copiedKey === 'caption' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedKey === 'caption' ? 'Copied!' : 'Copy Caption'}</span>
                    </button>
                  </div>
                  <pre className="mt-1.5 whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700">
                    {displayCaption}
                  </pre>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <Hash className="h-3 w-3" />
                      Hashtags
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('hashtags', displayHashtags)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:underline"
                    >
                      {copiedKey === 'hashtags' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedKey === 'hashtags' ? 'Copied!' : 'Copy Hashtags'}</span>
                    </button>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-700">{displayHashtags}</p>
                </div>

                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-900">
                      Pinned Comment
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy('comment', displayPinnedComment)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 hover:underline"
                    >
                      {copiedKey === 'comment' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedKey === 'comment' ? 'Copied!' : 'Copy Pinned Comment'}</span>
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-amber-950">
                    {displayPinnedComment}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                  <p className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                    <Video className="h-3.5 w-3.5 text-emerald-800" />
                    Manual Upload Guide (TikTok, WhatsApp Status, Instagram, Facebook &amp; Shorts):
                  </p>
                  <p className="mt-1">
                    1. Download your clean 9:16 video clip and AI voiceover (<code>.wav</code>).
                    <br />
                    2. Combine or upload manually on TikTok / CapCut / Instagram Reels / WhatsApp Status.
                    <br />
                    3. Paste the caption, hashtags, and your unique DukaLink product link in your bio or pinned comment.
                  </p>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
