import { GoogleGenAI } from '@google/genai';
import {
  sanitizeSpokenScript,
  VOICE_TONE_PRESETS,
  VoiceToneId,
} from '../src/utils/productClipKit';

export interface VoiceoverSynthesisRequest {
  script: string;
  toneId?: VoiceToneId;
  voice?: 'Puck' | 'Kore' | 'Fenrir' | 'Zephyr' | 'Charon';
}

export interface VoiceoverSynthesisResult {
  audioBase64: string;
  mimeType: string;
  mode: 'gemini' | 'sandbox';
  modelUsed: string;
  notice?: string;
}

// Dedicated v1beta client for Gemini Speech/Audio API (server-side only, never exposed to client)
const audioAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

function wrapPcm16MonoAsWav(pcmBuffer: Buffer, sampleRate = 24000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function ensureWavBase64(base64Data: string, mimeType?: string): { audioBase64: string; mimeType: string } {
  const buf = Buffer.from(base64Data, 'base64');
  const hasRiffHeader =
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE';

  if (hasRiffHeader || (mimeType && mimeType.includes('wav'))) {
    return { audioBase64: base64Data, mimeType: 'audio/wav' };
  }

  // Raw 16-bit PCM fallback wrapping
  const rateMatch = mimeType?.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const wavBuf = wrapPcm16MonoAsWav(buf, Number.isFinite(sampleRate) ? sampleRate : 24000);
  return {
    audioBase64: wavBuf.toString('base64'),
    mimeType: 'audio/wav',
  };
}

/**
 * Generates a gentle rhythmic sandbox preview WAV chime only when GEMINI_API_KEY is not configured.
 */
function buildSandboxPreviewWavBase64(scriptLength: number): string {
  const sampleRate = 24000;
  const durationSeconds = Math.min(6.0, Math.max(2.6, scriptLength / 45));
  const totalSamples = Math.floor(sampleRate * durationSeconds);
  const pcm = Buffer.alloc(totalSamples * 2);

  // Warm fintech chime + speech-cadence envelope tones (never pretending to be Gemini AI)
  const notes = [329.63, 392.0, 493.88, 523.25, 392.0, 440.0];
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const slot = Math.floor(t / (durationSeconds / notes.length));
    const freq = notes[Math.min(notes.length - 1, slot)];
    const slotStart = slot * (durationSeconds / notes.length);
    const localT = t - slotStart;
    const slotLen = durationSeconds / notes.length;
    const env =
      Math.sin(Math.min(1, localT / 0.04) * (Math.PI / 2)) *
      Math.exp(-2.8 * (localT / slotLen));
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.24 * env;
    const int16 = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
    pcm.writeInt16LE(int16, i * 2);
  }

  return wrapPcm16MonoAsWav(pcm, sampleRate).toString('base64');
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('404') || msg.toLowerCase().includes('not found');
}

export async function synthesizeProductVoiceover(
  req: VoiceoverSynthesisRequest
): Promise<VoiceoverSynthesisResult> {
  const cleanScript = sanitizeSpokenScript(req.script);
  if (cleanScript.length < 10) {
    throw new Error('Voiceover script must be at least 10 characters.');
  }
  if (cleanScript.length > 1200) {
    throw new Error('Voiceover script must be 1,200 characters or fewer.');
  }

  const preset =
    VOICE_TONE_PRESETS.find((p) => p.id === req.toneId) ?? VOICE_TONE_PRESETS[0];
  const selectedVoice = req.voice ?? preset.voice;

  // Sandbox fallback ONLY when GEMINI_API_KEY is not configured in environment
  if (!audioAi) {
    return {
      audioBase64: buildSandboxPreviewWavBase64(cleanScript.length),
      mimeType: 'audio/wav',
      mode: 'sandbox',
      modelUsed: 'sandbox-preview-audio',
      notice:
        'GEMINI_API_KEY is not configured yet—playing local sandbox preview audio + browser voice preview. Add GEMINI_API_KEY in Secrets for Gemini AI voiceovers.',
    };
  }

  // Primary: gemini-3.8-flash-tts with speech_metadata (no inline stage directions in spoken text)
  const interactionModels: Array<'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts'> = [
    'gemini-3.8-flash-tts',
    'gemini-3.8-flash-lite-tts',
  ];

  let lastError: unknown = null;

  for (const modelName of interactionModels) {
    try {
      const interaction = await audioAi.interactions.create({
        model: modelName,
        input: [
          {
            type: 'text',
            text: cleanScript,
            annotations: [
              {
                type: 'speech_metadata',
                style: preset.stylePrompt,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice: selectedVoice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (audio?.data) {
        const normalized = ensureWavBase64(audio.data, audio.mime_type);
        return {
          audioBase64: normalized.audioBase64,
          mimeType: normalized.mimeType,
          mode: 'gemini',
          modelUsed: modelName,
        };
      }
    } catch (err) {
      lastError = err;
      if (!isModelNotFoundError(err)) {
        throw err;
      }
    }
  }

  // Secondary fallback: gemini-2.5-flash-tts / gemini-2.5-flash-preview-tts via generateContent
  const legacyTtsModels = ['gemini-2.5-flash-tts', 'gemini-2.5-flash-preview-tts'];
  for (const legacyModel of legacyTtsModels) {
    try {
      const response = await audioAi.models.generateContent({
        model: legacyModel,
        contents: [{ parts: [{ text: cleanScript }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: selectedVoice,
              },
            },
          },
        },
      });
      const inlinePart = response.candidates?.[0]?.content?.parts?.find(
        (p) => Boolean(p.inlineData?.data)
      );
      if (inlinePart?.inlineData?.data) {
        const normalized = ensureWavBase64(
          inlinePart.inlineData.data,
          inlinePart.inlineData.mimeType
        );
        return {
          audioBase64: normalized.audioBase64,
          mimeType: normalized.mimeType,
          mode: 'gemini',
          modelUsed: legacyModel,
        };
      }
    } catch (err) {
      lastError = err;
      if (!isModelNotFoundError(err)) {
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Gemini Text-to-Speech did not return an audio track.');
}
