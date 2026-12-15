import { useEffect, useRef, useState } from "react";

import type { SyncSnapshot } from "../lib/types/syncSnapshot";
import {
  resolveSmoothedEta,
  resolveSmoothedPercent,
  smoothSpeed,
} from "./syncStatusDialogLogic";

const RATE_WINDOW = 10;

interface RateSample {
  time: number;
  bytes: number;
}

interface SyncStatusProgress {
  /** Smoothed overall percent, null until the plan's size is known. */
  smoothedPercent: number | null;
  /** Smoothed time left, null until a rate has been measured. */
  etaSeconds: number | null;
  /** Smoothed transfer rate, null until one has been measured. */
  speedBytesPerSec: number | null;
  /** Seconds left before the engine retries a failed cycle, 0 for none. */
  retryCountdown: number;
}

/** The numbers the widget measures across snapshots: percent, speed, time left, retry countdown. */
export function useSyncStatusProgress(snapshot: SyncSnapshot): SyncStatusProgress {
  const isInProgress = snapshot.isActive;
  const effectiveInProgress = snapshot.effectiveInProgress;

  const rawPercent =
    isInProgress &&
    snapshot.totalFiles > 0 &&
    snapshot.overallPercent === 0 &&
    snapshot.bytesExpected === 0
      ? null
      : snapshot.overallPercent;
  const [smoothedPercent, setSmoothedPercent] = useState<number | null>(
    rawPercent,
  );
  const previousSessionRef = useRef<number | null>(null);
  const previousTotalFilesRef = useRef<number>(snapshot.totalFiles);
  const previousFailedFilesRef = useRef<number>(snapshot.failedFiles);
  const previousBytesExpectedRef = useRef<number>(snapshot.bytesExpected);

  useEffect(() => {
    const newSession = snapshot.startedAt !== previousSessionRef.current;
    // A re-plan (bytesExpected changes), a retry that resets transferred bytes,
    // a partial failure (failedFiles grows), or more files queued (totalFiles
    // grows) all legitimately LOWER overallPercent. Re-seed in those cases so
    // the monotonic-max smoothing can't pin the ring at a stale high-water mark
    // for the rest of the session (the "stuck high" bug).
    const replanned =
      snapshot.totalFiles > previousTotalFilesRef.current ||
      snapshot.failedFiles > previousFailedFilesRef.current ||
      snapshot.bytesExpected !== previousBytesExpectedRef.current;

    previousSessionRef.current = snapshot.startedAt;
    previousTotalFilesRef.current = snapshot.totalFiles;
    previousFailedFilesRef.current = snapshot.failedFiles;
    previousBytesExpectedRef.current = snapshot.bytesExpected;

    setSmoothedPercent((previous) =>
      resolveSmoothedPercent(previous, rawPercent, newSession || replanned),
    );
  }, [
    rawPercent,
    snapshot.startedAt,
    snapshot.totalFiles,
    snapshot.failedFiles,
    snapshot.bytesExpected,
  ]);

  const rateSamplesRef = useRef<RateSample[]>([]);
  // Running EMA of the transfer rate. Held in a ref (not state) so each tick
  // folds into the previous smoothed value without re-triggering the effect.
  const smoothedSpeedRef = useRef<number | null>(null);
  // Running EMA of the derived ETA. Smoothing the speed alone leaves the ETA
  // lurching when the plan grows (numerator steps up); this damps that. Held in
  // a ref for the same reason as the speed EMA. Reset alongside the speed EMA.
  const smoothedEtaRef = useRef<number | null>(null);
  // The session the rate samples / smoothed speed belong to. Used to re-seed on
  // a session change — see the comment in the effect below.
  const speedSessionRef = useRef<number | null>(null);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const [speedBytesPerSec, setSpeedBytesPerSec] = useState<number | null>(null);

  useEffect(() => {
    if (
      !effectiveInProgress ||
      snapshot.combinedBytesExpected === 0 ||
      snapshot.combinedProgressBytes === 0
    ) {
      rateSamplesRef.current = [];
      smoothedSpeedRef.current = null;
      smoothedEtaRef.current = null;
      setEtaSeconds(null);
      setSpeedBytesPerSec(null);
      return;
    }

    // A new session must not inherit the previous session's samples or smoothed
    // speed: the EMA persists a stale value for several ticks (α=0.25), so a
    // carry-over would mis-report speed/ETA at the start of the next sync. The
    // reset guard above only fires at combinedProgressBytes === 0; if a
    // session's first snapshot already carries progress (a coalesced first
    // emit), that guard misses it. Re-seed on startedAt explicitly — exactly as
    // the percent-smoothing effect does with previousSessionRef.
    if (snapshot.startedAt !== speedSessionRef.current) {
      speedSessionRef.current = snapshot.startedAt;
      rateSamplesRef.current = [];
      smoothedSpeedRef.current = null;
      smoothedEtaRef.current = null;
    }

    const now = Date.now();
    const samples = rateSamplesRef.current;
    const lastSample = samples.length > 0 ? samples[samples.length - 1] : null;

    if (!lastSample || snapshot.combinedProgressBytes !== lastSample.bytes) {
      samples.push({ time: now, bytes: snapshot.combinedProgressBytes });
      if (samples.length > RATE_WINDOW) {
        samples.splice(0, samples.length - RATE_WINDOW);
      }
    }

    if (samples.length < 2) {
      smoothedEtaRef.current = null;
      setEtaSeconds(null);
      return;
    }

    const oldest = samples[0];
    const newest = samples[samples.length - 1];
    const elapsed = (newest.time - oldest.time) / 1000;
    const processedBytes = newest.bytes - oldest.bytes;

    if (elapsed <= 0 || processedBytes <= 0) {
      return;
    }

    const rate = processedBytes / elapsed;
    const smoothed = smoothSpeed(smoothedSpeedRef.current, rate);
    smoothedSpeedRef.current = smoothed;
    setSpeedBytesPerSec(smoothed);

    const remainingBytes =
      snapshot.combinedBytesExpected - snapshot.combinedProgressBytes;
    // Cap the RAW estimate before smoothing so a transient huge value can't
    // spike the EMA, then EMA-smooth the ETA itself — the speed is already
    // smoothed, but the numerator steps up as the plan grows, so the raw ETA
    // still lurches without this (F-4).
    const rawEta = Math.min(remainingBytes / smoothed, 86400);
    const smoothedEta = resolveSmoothedEta(smoothedEtaRef.current, rawEta);
    smoothedEtaRef.current = smoothedEta;
    setEtaSeconds(smoothedEta);
  }, [
    effectiveInProgress,
    snapshot.combinedBytesExpected,
    snapshot.combinedProgressBytes,
    snapshot.startedAt,
  ]);

  const [retryCountdown, setRetryCountdown] = useState(0);
  useEffect(() => {
    if (snapshot.retryInSecs <= 0) {
      setRetryCountdown(0);
      return;
    }

    setRetryCountdown(snapshot.retryInSecs);

    const timer = setInterval(() => {
      setRetryCountdown((previous) => {
        if (previous <= 1) {
          clearInterval(timer);
          return 0;
        }

        return previous - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [snapshot.retryInSecs]);

  return { smoothedPercent, etaSeconds, speedBytesPerSec, retryCountdown };
}
