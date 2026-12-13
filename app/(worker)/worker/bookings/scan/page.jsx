'use client';

/**
 * WP-05 — Worker QR Scanner Page
 * Traceability: PondFish Worker Portal Spec (Section 13)
 * Camera QR scanner with MediaDevices.getUserMedia and fallback manual booking code entry.
 * Direct cryptographic verification against /api/v1/worker/bookings/verify-qr.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import jsQR from 'jsqr';

const SCAN_INTERVAL_MS = 160;
const MAX_FRAME_SIZE = 800;
const CAMERA_ERROR = 'Camera is currently unavailable. Please enter the booking code manually below.';

export default function WorkerQrScannerPage() {
  const router = useRouter();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const verificationRef = useRef(null);
  const navigatingRef = useRef(false);

  const [hasCamera, setHasCamera] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [cameraError, setCameraError] = useState(null);
  const [manualToken, setManualToken] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [scanError, setScanError] = useState(null);

  useEffect(() => () => verificationRef.current?.abort(), []);

  const handleVerify = useCallback(async (input) => {
    const code = input.trim();
    if (!code || verificationRef.current || navigatingRef.current) return;

    const controller = new AbortController();
    verificationRef.current = controller;
    setScanError(null);
    setVerifying(true);

    try {
      const signedTicket = code.startsWith('PFQR.');
      const response = signedTicket
        ? await fetch('/api/v1/worker/bookings/verify-qr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ qrCodeData: code }),
        })
        : await fetch(`/api/v1/worker/bookings/search?q=${encodeURIComponent(code)}`, {
          credentials: 'include',
          signal: controller.signal,
        });
      const json = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !json.success) {
        if (response.status === 401 || (response.status === 403 && json.error?.code !== 'STORE_MISMATCH')) {
          navigatingRef.current = true;
          streamRef.current?.getTracks().forEach((track) => track.stop());
          localStorage.removeItem('pondfish_worker_token');
          localStorage.removeItem('pondfish_worker_info');
          router.replace('/worker/login');
          return;
        }
        setScanError(json.error?.message || 'Invalid QR code. Please ask the customer for the correct booking QR.');
        return;
      }

      const booking = signedTicket ? json.data : json.data?.find(
        (result) => result.booking_code?.toUpperCase() === code.toUpperCase(),
      );
      if (!booking?.id) {
        setScanError('No booking matches that reference. Check the full code and try again.');
        return;
      }

      navigatingRef.current = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      router.push(`/worker/bookings/${encodeURIComponent(booking.id)}`);
    } catch {
      if (!controller.signal.aborted) {
        setScanError('Unable to reach the verification server. Check your connection and try again.');
      }
    } finally {
      verificationRef.current = null;
      if (!controller.signal.aborted && !navigatingRef.current) setVerifying(false);
    }
  }, [router]);

  useEffect(() => {
    const video = videoRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access requires a secure connection and a compatible browser. Use manual booking lookup.');
      return;
    }

    const canvas = document.createElement('canvas');
    const frame = canvas.getContext('2d', { willReadFrequently: true });
    if (!frame) {
      setCameraError(CAMERA_ERROR);
      return;
    }

    let disposed = false;
    let stream;
    let timer;
    let previousTicket;
    let framesWithoutTicket = 0;

    function readFrame() {
      if (disposed || navigatingRef.current) return;
      if (!verificationRef.current && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        const scale = Math.min(1, MAX_FRAME_SIZE / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        frame.drawImage(video, 0, 0, width, height);
        const pixels = frame.getImageData(0, 0, width, height).data;
        const ticket = jsQR(pixels, width, height, { inversionAttempts: 'dontInvert' })?.data;
        if (ticket?.startsWith('PFQR.')) {
          if (ticket !== previousTicket) handleVerify(ticket);
          previousTicket = ticket;
          framesWithoutTicket = 0;
        } else if (++framesWithoutTicket >= 6) {
          previousTicket = null;
        }
      }
      timer = window.setTimeout(readFrame, SCAN_INTERVAL_MS);
    }

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (disposed || navigatingRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();
        if (disposed) return;
        setHasCamera(true);
        readFrame();
      } catch (error) {
        stream?.getTracks().forEach((track) => track.stop());
        if (disposed) return;
        setHasCamera(false);
        setCameraError(error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError'
          ? 'Camera permission was denied. Allow it in your browser or enter the booking code manually.'
          : CAMERA_ERROR);
      }
    }

    startCamera();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (streamRef.current === stream) streamRef.current = null;
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [cameraAttempt, handleVerify]);

  return (
    <div style={{ maxWidth: '640px', margin: '0 auto' }}>
      <div style={{ textAlign: 'center', marginBottom: '24px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: '900', color: '#0F2C59', margin: '0 0 6px 0', letterSpacing: '-0.02em' }}>
          Scan Customer Booking QR
        </h1>
        <p style={{ fontSize: '13px', color: '#64748B', margin: 0, fontWeight: '500' }}>
          Align the customer&apos;s digital pickup QR ticket within the camera frame
        </p>
      </div>

      {/* Verification Error Notice */}
      {scanError && (
        <div
          role="alert"
          style={{
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            borderRadius: '12px',
            padding: '16px',
            marginBottom: '20px',
            color: '#DC2626',
            fontSize: '14px',
            lineHeight: 1.5,
          }}
        >
          <strong style={{ color: '#DC2626' }}>QR Verification Notice:</strong>
          <div style={{ marginTop: '4px' }}>{scanError}</div>
        </div>
      )}

      {/* Viewfinder Card */}
      <div
        style={{
          background: '#FFFFFF',
          border: '1px solid #E2E8F0',
          borderRadius: '16px',
          overflow: 'hidden',
          marginBottom: '24px',
          position: 'relative',
          boxShadow: '0 4px 16px rgba(15, 44, 89, 0.04)',
        }}
      >
        <div
          style={{
            width: '100%',
            height: '360px',
            background: '#0F2C59',
            position: 'relative',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {/* Active Video Stream */}
          <video
            ref={videoRef}
            playsInline
            muted
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: hasCamera ? 'block' : 'none',
            }}
          />

          {/* Camera Permission / Unavailable Message */}
          {!hasCamera && (
            <div style={{ padding: '24px', textAlign: 'center', color: '#CBD5E1' }}>
              <div style={{ width: '56px', height: '56px', margin: '0 auto 14px', borderRadius: '14px', background: 'rgba(255, 255, 255, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </div>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF', marginBottom: '6px' }}>
                Camera Viewfinder
              </div>
              <div style={{ fontSize: '13px', marginBottom: '16px', color: '#94A3B8' }}>
                {cameraError || 'Allow camera permission to scan QR tickets directly.'}
              </div>
              <button
                onClick={() => {
                  setCameraError(null);
                  setCameraAttempt((attempt) => attempt + 1);
                }}
                style={{
                  background: '#1E56A0',
                  border: 'none',
                  color: '#FFFFFF',
                  padding: '9px 18px',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: '800',
                  cursor: 'pointer',
                  boxShadow: '0 2px 8px rgba(30, 86, 160, 0.3)',
                }}
              >
                Retry Camera Access
              </button>
            </div>
          )}

          {/* Target Scanning Reticle Overlay */}
          {hasCamera && (
            <div
              style={{
                position: 'absolute',
                width: '240px',
                height: '240px',
                border: '2px dashed #93CCFF',
                borderRadius: '16px',
                boxShadow: '0 0 0 9999px rgba(15, 44, 89, 0.5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <div
                style={{
                  color: '#FFFFFF',
                  fontSize: '11px',
                  fontWeight: '800',
                  textTransform: 'uppercase',
                  background: 'rgba(15, 44, 89, 0.9)',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  letterSpacing: '0.05em',
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                }}
              >
                Scan Target Area
              </div>
            </div>
          )}
        </div>

        <div style={{ padding: '16px', background: '#F8FAFC', textAlign: 'center', borderTop: '1px solid #E2E8F0' }}>
          <span style={{ fontSize: '12px', color: '#64748B', fontWeight: '500' }}>
            Tip: Hold the customer&apos;s phone steadily about 6–10 inches from the camera.
          </span>
        </div>
      </div>

      {/* Fallback Manual Code / Token Entry Form */}
      <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '16px', padding: '26px', boxShadow: '0 4px 16px rgba(15, 44, 89, 0.04)' }}>
        <h2 style={{ fontSize: '16px', fontWeight: '800', color: '#0F2C59', margin: '0 0 6px 0' }}>
          Manual Booking or Token Entry
        </h2>
        <p style={{ fontSize: '13px', color: '#64748B', margin: '0 0 16px 0' }}>
          If the customer cannot present a QR or camera access is restricted, enter the booking reference code or token string:
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleVerify(manualToken);
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
        >
          <input
            type="text"
            aria-label="Booking reference or signed QR token"
            placeholder="Enter the full booking reference"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            style={{
              padding: '14px 16px',
              background: '#F8FAFC',
              border: '1px solid #CBD5E1',
              borderRadius: '10px',
              color: '#0F2C59',
              fontSize: '14px',
              outline: 'none',
            }}
          />

          <button
            type="submit"
            disabled={verifying || !manualToken.trim()}
            style={{
              padding: '14px',
              background: '#1E56A0',
              border: 'none',
              borderRadius: '10px',
              color: '#FFFFFF',
              fontSize: '14px',
              fontWeight: '800',
              cursor: verifying || !manualToken.trim() ? 'not-allowed' : 'pointer',
              opacity: verifying || !manualToken.trim() ? 0.6 : 1,
              boxShadow: '0 2px 8px rgba(30, 86, 160, 0.2)',
            }}
          >
            {verifying ? 'Verifying with Server...' : 'Verify & Open Booking Details →'}
          </button>
        </form>
      </div>
    </div>
  );
}
