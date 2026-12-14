'use client';

import React, { useEffect, useRef } from 'react';
import type { LocalVideoTrack, RemoteVideoTrack } from 'livekit-client';

interface LiveKitVideoFeedProps {
  track: LocalVideoTrack | RemoteVideoTrack | null | undefined;
  muted?: boolean;
  className?: string;
}

export default function LiveKitVideoFeed({
  track,
  muted = true,
  className = 'h-full w-full object-cover',
}: LiveKitVideoFeedProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    if (!track) {
      el.srcObject = null;
      return;
    }

    el.srcObject = null;
    track.attach(el);
    return () => {
      try {
        track.detach(el);
      } catch {
        // Ignore detach errors when track was already torn down
      }
      el.srcObject = null;
    };
  }, [track]);

  if (!track) return null;

  return <video ref={videoRef} autoPlay playsInline muted={muted} className={className} />;
}
