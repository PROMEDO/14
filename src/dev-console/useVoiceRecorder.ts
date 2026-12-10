/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Microphone recording for voice → text: clean mono speech, a live level for the waveform,
 * and a hard stop at MAX_RECORD_SEC.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_RECORD_SEC } from './api';

function pickRecorderMime(): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const m of options) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}

export function useVoiceRecorder(
  onDone: (blob: Blob, mimeType: string, durationSec: number) => void,
  onError: (msg: string) => void
) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startRef = useRef(0);
  const cancelledRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const ctxRef = useRef<AudioContext | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const errorRef = useRef(onError);
  errorRef.current = onError;

  const cleanup = useCallback(() => {
    window.clearInterval(timerRef.current);
    window.cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    setRecording(false);
    setLevel(0);
  }, []);

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      errorRef.current('المتصفح لا يدعم تسجيل الصوت.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      streamRef.current = stream;
      const mime = pickRecorderMime();
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96_000 });
      chunksRef.current = [];
      cancelledRef.current = false;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        const dur = (Date.now() - startRef.current) / 1000;
        const type = (rec.mimeType || mime || 'audio/webm').split(';')[0];
        const blob = new Blob(chunksRef.current, { type });
        cleanup();
        if (!cancelledRef.current && blob.size > 0) doneRef.current(blob, type, dur);
      };
      recRef.current = rec;
      startRef.current = Date.now();
      rec.start(250);
      setRecording(true);
      setElapsed(0);
      timerRef.current = window.setInterval(() => {
        const s = (Date.now() - startRef.current) / 1000;
        setElapsed(s);
        if (s >= MAX_RECORD_SEC && rec.state !== 'inactive') rec.stop();
      }, 200);
      try {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        ctxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
          setLevel(Math.min(1, peak / 64));
          rafRef.current = window.requestAnimationFrame(tick);
        };
        tick();
      } catch {
        /* the level meter is optional */
      }
    } catch {
      cleanup();
      errorRef.current('لم يُسمح باستخدام الميكروفون. اسمح به من إعدادات المتصفح ثم جرّب مرة ثانية.');
    }
  }, [cleanup]);

  const stop = useCallback(() => {
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
  }, []);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    stop();
  }, [stop]);

  useEffect(() => () => cleanup(), [cleanup]);

  return { recording, elapsed, level, start, stop, cancel };
}
