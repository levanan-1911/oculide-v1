import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import LiveKitVideoFeed from '@/components/livekit/LiveKitVideoFeed';

describe('LiveKitVideoFeed stream isolation', () => {
  it('clears srcObject and detaches cleanly when switching tracks between students', () => {
    const trackA = {
      attach: vi.fn((el: HTMLVideoElement) => {
        Object.defineProperty(el, 'srcObject', { value: { id: 'stream-A' }, writable: true, configurable: true });
      }),
      detach: vi.fn(),
    } as any;

    const trackB = {
      attach: vi.fn((el: HTMLVideoElement) => {
        Object.defineProperty(el, 'srcObject', { value: { id: 'stream-B' }, writable: true, configurable: true });
      }),
      detach: vi.fn(),
    } as any;

    const { container, rerender, unmount } = render(<LiveKitVideoFeed track={trackA} />);
    const videoEl = container.querySelector('video') as HTMLVideoElement;
    expect(videoEl).not.toBeNull();
    expect(trackA.attach).toHaveBeenCalledWith(videoEl);

    rerender(<LiveKitVideoFeed track={trackB} />);
    expect(trackA.detach).toHaveBeenCalledWith(videoEl);
    expect(trackB.attach).toHaveBeenCalledWith(videoEl);

    unmount();
    expect(trackB.detach).toHaveBeenCalledWith(videoEl);
    expect(videoEl.srcObject).toBeNull();
  });
});
