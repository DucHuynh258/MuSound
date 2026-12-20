"use client";

interface PlayingEqualizerProps {
  isPlaying: boolean;
  theme?: "adaptive" | "immersive";
  className?: string;
}

const BARS = [
  { id: "1", delay: "0ms", duration: "880ms", pausedScale: 0.36 },
  { id: "2", delay: "220ms", duration: "720ms", pausedScale: 0.62 },
  { id: "3", delay: "420ms", duration: "980ms", pausedScale: 0.44 },
] as const;

export function PlayingEqualizer({
  isPlaying,
  theme = "adaptive",
  className = "",
}: PlayingEqualizerProps) {
  const barColorClass = theme === "immersive" ? "bg-white" : "bg-[var(--accent-text)]";

  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-3.5 w-3.5 items-end justify-center gap-[2px] ${className}`.trim()}
    >
      {BARS.map((bar) => (
        <span
          key={bar.id}
          data-bar={bar.id}
          className={`apple-eq-bar h-full w-[2.5px] rounded-full ${barColorClass} ${isPlaying ? "apple-eq-bar-playing" : ""}`}
          style={
            isPlaying
              ? {
                  animationDelay: bar.delay,
                  animationDuration: bar.duration,
                }
              : {
                  transform: `scaleY(${bar.pausedScale})`,
                }
          }
        />
      ))}
    </span>
  );
}
