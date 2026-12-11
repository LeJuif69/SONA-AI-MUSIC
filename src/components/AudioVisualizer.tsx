import { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/audioEngine';

interface AudioVisualizerProps {
  isPlaying: boolean;
  height?: number;
  barCount?: number;
  accentColor?: string;
}

export function AudioVisualizer({
  isPlaying,
  height = 36,
  barCount = 40,
  accentColor = '#f97316',
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const buffer = new Uint8Array(new ArrayBuffer(128));
    let rafId = 0;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const hasData = isPlaying && audioEngine.getFrequencyData(buffer);
      const step = Math.max(1, Math.floor(buffer.length / barCount));
      const gap = 2;
      const barWidth = Math.max(2, (w - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        const val = hasData ? buffer[i * step] / 255 : 0.08;
        const barH = Math.max(3, val * (h - 4));
        const x = i * (barWidth + gap);
        const y = h - barH;

        ctx.fillStyle = hasData && val > 0.35 ? accentColor : 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2);
        ctx.fill();
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, barCount, accentColor]);

  return (
    <canvas
      ref={canvasRef}
      width={240}
      height={height}
      className="w-full h-full block"
      aria-label="Audio spectrum visualizer"
    />
  );
}
