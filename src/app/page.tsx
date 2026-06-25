"use client";

import React, { useState, useRef, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  Upload,
  Play,
  Pause,
  Square,
  Volume2,
  Gauge,
  RotateCcw,
  X,
  FileAudio,
  Lock,
  Unlock,
  Radio,
  Timer,
  Music,
  BookOpen,
  Minus,
  Plus,
  SkipForward,
  SkipBack,
} from "lucide-react";

// ─── Types ──────────────────────────────────────────────────────────────────

interface PlaylistItem {
  id: string;
  name: string;
  url: string;
  duration: number;
  volume: number;
  speed: number;
  seekPosition: number;
}

interface CategoryState {
  files: PlaylistItem[];
  currentIndex: number;
  volume: number;
  speed: number;
  seekPosition: number;
}

interface TimerSettings {
  silenceDuration: number;
  musicDuration: number;
  azkarDuration: number;
  startFrom: number;
}

interface AutoChangeSettings {
  enabled: boolean;
  mode: "random" | "sequential";
  jumpInterval: number;
}

interface AppState {
  silence: CategoryState;
  music: CategoryState;
  azkar: CategoryState;
  timer: TimerSettings;
  autoChange: AutoChangeSettings;
  wakeLock: boolean;
  backgroundMode: boolean;
}

type Phase = "idle" | "silence" | "music" | "azkar";
type CategoryKey = "silence" | "music" | "azkar";

// ─── Constants ──────────────────────────────────────────────────────────────

const STORAGE_KEY = "meditation-loop-v5";
const PHASE_ORDER: CategoryKey[] = ["silence", "music", "azkar"];
const DURATION_MAP: Record<CategoryKey, keyof TimerSettings> = {
  silence: "silenceDuration",
  music: "musicDuration",
  azkar: "azkarDuration",
};

const defaultCategoryState: CategoryState = {
  files: [],
  currentIndex: 0,
  volume: 80,
  speed: 1,
  seekPosition: 0,
};

const defaultState: AppState = {
  silence: { ...defaultCategoryState },
  music: { ...defaultCategoryState },
  azkar: { ...defaultCategoryState },
  timer: { silenceDuration: 30, musicDuration: 30, azkarDuration: 30, startFrom: 0 },
  autoChange: { enabled: true, mode: "sequential", jumpInterval: 30 },
  wakeLock: true,
  backgroundMode: true,
};

function generateId() {
  return `f-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

// ─── IndexedDB Helpers (for file persistence) ──────────────────────────────

const FILE_DB_NAME = "meditation-loop-files";
const FILE_STORE = "files";

async function openFileDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(FILE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(FILE_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveFileToDB(id: string, file: File): Promise<void> {
  try {
    const db = await openFileDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILE_STORE, "readwrite");
      tx.objectStore(FILE_STORE).put(file, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore storage errors */
  }
}

async function loadFileFromDB(id: string): Promise<File | null> {
  try {
    const db = await openFileDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILE_STORE, "readonly");
      const req = tx.objectStore(FILE_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function deleteFileFromDB(id: string): Promise<void> {
  try {
    const db = await openFileDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILE_STORE, "readwrite");
      tx.objectStore(FILE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore */
  }
}

// ─── State Persistence ─────────────────────────────────────────────────────

interface FileMetadata {
  id: string;
  name: string;
  duration: number;
  volume: number;
  speed: number;
  seekPosition: number;
}

function loadState(): AppState {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      return {
        silence: { ...defaultState.silence, ...parsed.silence, files: parsed.silence?.files || [] },
        music: { ...defaultState.music, ...parsed.music, files: parsed.music?.files || [] },
        azkar: { ...defaultState.azkar, ...parsed.azkar, files: parsed.azkar?.files || [] },
        timer: { ...defaultState.timer, ...parsed.timer },
        autoChange: { ...defaultState.autoChange, ...parsed.autoChange },
        wakeLock: parsed.wakeLock ?? defaultState.wakeLock,
        backgroundMode: parsed.backgroundMode ?? defaultState.backgroundMode,
      };
    }
  } catch {
    /* ignore */
  }
  return defaultState;
}

function saveState(state: AppState) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...state,
        silence: {
          ...state.silence,
          files: state.silence.files.map((f): FileMetadata => ({
            id: f.id, name: f.name, duration: f.duration,
            volume: f.volume, speed: f.speed, seekPosition: f.seekPosition,
          })),
        },
        music: {
          ...state.music,
          files: state.music.files.map((f): FileMetadata => ({
            id: f.id, name: f.name, duration: f.duration,
            volume: f.volume, speed: f.speed, seekPosition: f.seekPosition,
          })),
        },
        azkar: {
          ...state.azkar,
          files: state.azkar.files.map((f): FileMetadata => ({
            id: f.id, name: f.name, duration: f.duration,
            volume: f.volume, speed: f.speed, seekPosition: f.seekPosition,
          })),
        },
      })
    );
  } catch {
    /* ignore */
  }
}

// ─── Helper Functions ───────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return "0:00";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatSeconds(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return "0";
  return `${Math.floor(seconds)}`;
}

function getNextPhaseWithFiles(currentPhase: CategoryKey, st: AppState): CategoryKey | null {
  const currentIdx = PHASE_ORDER.indexOf(currentPhase);
  for (let i = 1; i <= PHASE_ORDER.length; i++) {
    const nextIdx = (currentIdx + i) % PHASE_ORDER.length;
    const nextCat = PHASE_ORDER[nextIdx];
    if (st[nextCat].files.length > 0) {
      return nextCat;
    }
  }
  // If no other phase has files, loop on current if it has files
  if (st[currentPhase].files.length > 0) return currentPhase;
  return null;
}

function getFirstPhaseWithFiles(st: AppState): CategoryKey | null {
  for (const cat of PHASE_ORDER) {
    if (st[cat].files.length > 0) return cat;
  }
  return null;
}

function hasAnyFiles(st: AppState): boolean {
  return PHASE_ORDER.some((cat) => st[cat].files.length > 0);
}

// ─── Crossfade Audio Helper ────────────────────────────────────────────────

function fadeAudioVolume(
  audio: HTMLAudioElement,
  from: number,
  to: number,
  duration: number,
  onComplete?: () => void
) {
  const steps = 15;
  const interval = duration / steps;
  const delta = (to - from) / steps;
  let step = 0;

  audio.volume = from;

  const timer = setInterval(() => {
    step++;
    audio.volume = Math.max(0, Math.min(1, from + delta * step));
    if (step >= steps) {
      clearInterval(timer);
      audio.volume = to;
      onComplete?.();
    }
  }, interval);
}

// ─── Circular Timer Component ───────────────────────────────────────────────

function CircularTimer({
  remaining,
  total,
  phase,
  loopCount,
}: {
  remaining: number;
  total: number;
  phase: Phase;
  loopCount: number;
}) {
  const size = 200;
  const strokeWidth = 3;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = total > 0 ? remaining / total : 0;
  const offset = circumference * (1 - progress);

  const phaseIcon =
    phase === "silence" ? "🤫" : phase === "music" ? "🎵" : phase === "azkar" ? "📿" : "🧘";
  const phaseText =
    phase === "silence" ? "صمت" : phase === "music" ? "موسيقى" : phase === "azkar" ? "اذكار" : "جاهز";

  const getStroke = () => {
    if (phase === "music") return "url(#timerGradientMusic)";
    if (phase === "azkar") return "url(#timerGradientAzkar)";
    return "url(#timerGradient)";
  };

  const getRingClass = () => {
    if (phase === "music") return "music-ring";
    if (phase === "azkar") return "azkar-ring";
    return "";
  };

  const getTextColor = () => {
    if (phase === "silence") return "text-[#b8a5d8]";
    if (phase === "music") return "text-[#8ac4ad]";
    if (phase === "azkar") return "text-[#d9af8a]";
    return "text-[#ddd6cc]/30";
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          className="-rotate-90"
          viewBox={`0 0 ${size} ${size}`}
        >
          <defs>
            <linearGradient id="timerGradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#a78bca" />
              <stop offset="100%" stopColor="#c4b0e0" />
            </linearGradient>
            <linearGradient id="timerGradientMusic" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#6bb89a" />
              <stop offset="100%" stopColor="#8ac4ad" />
            </linearGradient>
            <linearGradient id="timerGradientAzkar" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#c9976a" />
              <stop offset="100%" stopColor="#d9af8a" />
            </linearGradient>
          </defs>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            className="timer-ring-bg"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={getStroke()}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className={`timer-ring-progress ${getRingClass()}`}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl mb-1">{phaseIcon}</span>
          <span className={`text-4xl font-extralight tabular-nums tracking-wide ${getTextColor()}`}>
            {Math.ceil(remaining)}
          </span>
          <span className={`text-[11px] mt-0.5 ${getTextColor()} opacity-50`}>{phaseText}</span>
        </div>
      </div>
      {loopCount > 0 && (
        <div className="text-[10px] text-[#ddd6cc]/20 tracking-wider">الدورة {loopCount}</div>
      )}
    </div>
  );
}

// ─── Playlist Item Component ────────────────────────────────────────────────

function PlaylistItemRow({
  item,
  isActive,
  category,
  onSelect,
  onRemove,
  onFileVolumeChange,
  onFileSpeedChange,
}: {
  item: PlaylistItem;
  isActive: boolean;
  category: CategoryKey;
  onSelect: () => void;
  onRemove: () => void;
  onFileVolumeChange: (volume: number) => void;
  onFileSpeedChange: (speed: number) => void;
}) {
  const sliderClass =
    category === "silence"
      ? "slider-violet"
      : category === "music"
        ? "slider-emerald"
        : "slider-amber";
  const labelColor =
    category === "silence"
      ? "text-[#a78bca]/50"
      : category === "music"
        ? "text-[#6bb89a]/50"
        : "text-[#c9976a]/50";
  const iconColor =
    category === "silence"
      ? "text-[#a78bca]/40"
      : category === "music"
        ? "text-[#6bb89a]/40"
        : "text-[#c9976a]/40";

  const activeClass = isActive
    ? category === "silence"
      ? "active-silence border border-[#a78bca]/10"
      : category === "music"
        ? "active-music border border-[#6bb89a]/10"
        : "active-azkar border border-[#c9976a]/10"
    : "border border-transparent";

  return (
    <div
      className={`playlist-item px-3 py-2.5 cursor-pointer ${activeClass}`}
      onClick={onSelect}
    >
      <div className="flex items-center gap-2.5">
        <FileAudio
          className={`w-3.5 h-3.5 shrink-0 ${isActive ? iconColor.replace("/40", "/70") : "text-[#ddd6cc]/20"}`}
        />
        <span
          className={`text-[12px] truncate flex-1 ${isActive ? "text-[#ddd6cc]/80" : "text-[#ddd6cc]/40"}`}
        >
          {item.name}
        </span>
        <span className={`text-[10px] tabular-nums ${isActive ? labelColor : "text-[#ddd6cc]/15"}`}>
          {item.duration > 0 ? formatDuration(item.duration) : ""}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="delete-btn p-1 rounded-md"
        >
          <X className="w-3 h-3 text-[#c75050]/60" />
        </button>
      </div>
      {isActive && (
        <div className="mt-2.5 space-y-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-2">
            <Volume2 className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
            <Slider
              value={[item.volume]}
              min={0}
              max={100}
              step={1}
              className={`flex-1 ${sliderClass}`}
              onValueChange={([v]) => onFileVolumeChange(v)}
            />
            <span className={`text-[10px] ${labelColor} w-8 text-left tabular-nums`}>
              {item.volume}%
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Gauge className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
            <Slider
              value={[item.speed * 100]}
              min={25}
              max={500}
              step={25}
              className={`flex-1 ${sliderClass}`}
              onValueChange={([v]) => onFileSpeedChange(v / 100)}
            />
            <span className={`text-[10px] ${labelColor} w-8 text-left tabular-nums`}>
              {item.speed}x
            </span>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            {[0.5, 1, 1.5, 2, 3, 4, 5].map((s) => {
              const isActiveSpeed = Math.abs(item.speed - s) < 0.01;
              const chipColor = isActiveSpeed
                ? category === "silence"
                  ? "bg-[#a78bca]/15 text-[#a78bca]/70 border border-[#a78bca]/15"
                  : category === "music"
                    ? "bg-[#6bb89a]/15 text-[#6bb89a]/70 border border-[#6bb89a]/15"
                    : "bg-[#c9976a]/15 text-[#c9976a]/70 border border-[#c9976a]/15"
                : "text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 border border-transparent";
              return (
                <button
                  key={s}
                  className={`text-[9px] px-1.5 py-0.5 rounded-full transition-all ${chipColor}`}
                  onClick={() => onFileSpeedChange(s)}
                >
                  {s}x
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Upload Zone Component ──────────────────────────────────────────────────

function UploadZone({
  category,
  onFiles,
}: {
  category: CategoryKey;
  onFiles: (files: FileList) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const getZoneClass = () => {
    if (category === "music") return "upload-zone-music";
    if (category === "azkar") return "upload-zone-azkar";
    return "upload-zone";
  };

  const getIconColor = () => {
    if (category === "music") return "text-[#6bb89a]/25";
    if (category === "azkar") return "text-[#c9976a]/25";
    return "text-[#a78bca]/25";
  };

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer.files.length > 0) onFiles(e.dataTransfer.files);
    },
    [onFiles]
  );

  return (
    <div
      onDrop={handleDrop}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={() => inputRef.current?.click()}
      className={getZoneClass()}
    >
      <div className="flex flex-col items-center gap-1.5 py-3 px-3 cursor-pointer">
        <Upload className={`w-4 h-4 ${getIconColor()}`} />
        <span className="text-[11px] text-[#ddd6cc]/20">اسحب ملف صوتي أو اختر</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac,.webm,.opus"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

// ─── Seek Controls Component ────────────────────────────────────────────────

function SeekControls({
  currentTime,
  duration,
  onSeek,
  color,
}: {
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  color: "violet" | "emerald" | "amber";
}) {
  const getSliderClass = () => {
    if (color === "violet") return "slider-violet";
    if (color === "emerald") return "slider-emerald";
    return "slider-amber";
  };

  const seek = (delta: number) => {
    const newTime = Math.max(0, Math.min(duration, currentTime + delta));
    onSeek(newTime);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1 justify-center flex-wrap">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-[10px] gap-0.5 text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 hover:bg-[#ddd6cc]/[0.03]"
          onClick={() => seek(-60)}
        >
          1د
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-[10px] gap-0.5 text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 hover:bg-[#ddd6cc]/[0.03]"
          onClick={() => seek(-10)}
        >
          10ث
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-[10px] gap-0.5 text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 hover:bg-[#ddd6cc]/[0.03]"
          onClick={() => onSeek(0)}
        >
          <RotateCcw className="w-3 h-3" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-[10px] gap-0.5 text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 hover:bg-[#ddd6cc]/[0.03]"
          onClick={() => seek(10)}
        >
          +10ث
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-[10px] gap-0.5 text-[#ddd6cc]/20 hover:text-[#ddd6cc]/40 hover:bg-[#ddd6cc]/[0.03]"
          onClick={() => seek(60)}
        >
          +1د
        </Button>
      </div>
      {duration > 0 && (
        <div className="flex items-center gap-2.5">
          <span className="text-[10px] text-[#ddd6cc]/15 w-8 text-center tabular-nums">
            {formatSeconds(currentTime)}ث
          </span>
          <Slider
            value={[currentTime]}
            min={0}
            max={duration}
            step={0.5}
            className={`flex-1 ${getSliderClass()}`}
            onValueChange={([v]) => onSeek(v)}
          />
          <span className="text-[10px] text-[#ddd6cc]/15 w-8 text-center tabular-nums">
            {formatSeconds(duration)}ث
          </span>
        </div>
      )}
    </div>
  );
}

// ─── Category Section Component ─────────────────────────────────────────────

function CategorySection({
  title,
  icon: Icon,
  category,
  state,
  isActive,
  isRunning,
  onFileUpload,
  removeFile,
  selectFile,
  handleFileVolumeChange,
  handleFileSpeedChange,
  seekTime,
  duration,
  onSeek,
  sliderColor,
}: {
  title: string;
  icon: React.ElementType;
  category: CategoryKey;
  state: CategoryState;
  isActive: boolean;
  isRunning: boolean;
  onFileUpload: (files: FileList) => void;
  removeFile: (index: number) => void;
  selectFile: (index: number) => void;
  handleFileVolumeChange: (fileIndex: number, volume: number) => void;
  handleFileSpeedChange: (fileIndex: number, speed: number) => void;
  seekTime: number;
  duration: number;
  onSeek: (time: number) => void;
  sliderColor: "violet" | "emerald" | "amber";
}) {
  const borderColor = isActive
    ? category === "silence"
      ? "border-[#a78bca]/10"
      : category === "music"
        ? "border-[#6bb89a]/10"
        : "border-[#c9976a]/10"
    : "border-[#ddd6cc]/[0.04]";

  const titleColor =
    category === "silence"
      ? "text-[#b8a5d8]/70"
      : category === "music"
        ? "text-[#8ac4ad]/70"
        : "text-[#d9af8a]/70";
  const iconColor =
    category === "silence"
      ? "text-[#a78bca]/50"
      : category === "music"
        ? "text-[#6bb89a]/50"
        : "text-[#c9976a]/50";

  const activeClass =
    isActive && isRunning
      ? category === "silence"
        ? "active-silence"
        : category === "music"
          ? "active-music"
          : "active-azkar"
      : "";

  return (
    <section
      className={`category-card p-3.5 space-y-3 border ${borderColor} ${activeClass} transition-all duration-500`}
    >
      <div className="flex items-center gap-2.5">
        <Icon className={`w-4 h-4 ${iconColor}`} />
        <h2 className={`text-[12px] font-medium ${titleColor}`}>{title}</h2>
        {isActive && isRunning && (
          <span
            className={`w-1.5 h-1.5 rounded-full phase-dot ${
              category === "silence"
                ? "bg-[#a78bca]"
                : category === "music"
                  ? "bg-[#6bb89a]"
                  : "bg-[#c9976a]"
            }`}
          />
        )}
      </div>

      <UploadZone category={category} onFiles={onFileUpload} />

      {state.files.length > 0 && (
        <div className="max-h-32 overflow-y-auto custom-scrollbar space-y-1">
          {state.files.map((file, idx) => (
            <PlaylistItemRow
              key={file.id}
              item={file}
              isActive={idx === state.currentIndex}
              category={category}
              onSelect={() => selectFile(idx)}
              onRemove={() => removeFile(idx)}
              onFileVolumeChange={(v) => handleFileVolumeChange(idx, v)}
              onFileSpeedChange={(s) => handleFileSpeedChange(idx, s)}
            />
          ))}
        </div>
      )}

      {state.files.length > 0 && (
        <SeekControls
          currentTime={seekTime}
          duration={duration}
          onSeek={onSeek}
          color={sliderColor}
        />
      )}
    </section>
  );
}

// ─── Timer Input Component ──────────────────────────────────────────────────

function TimerInput({
  label,
  value,
  onChange,
  color,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  color: "silence" | "music" | "azkar";
}) {
  const inputClass =
    color === "silence"
      ? "timer-input timer-input-silence"
      : color === "music"
        ? "timer-input timer-input-music"
        : "timer-input timer-input-azkar";

  const labelColor =
    color === "silence"
      ? "text-[#a78bca]/45"
      : color === "music"
        ? "text-[#6bb89a]/45"
        : "text-[#c9976a]/45";

  const valueColor =
    color === "silence"
      ? "text-[#b8a5d8]/60"
      : color === "music"
        ? "text-[#8ac4ad]/60"
        : "text-[#d9af8a]/60";

  const adjust = (delta: number) => {
    const newVal = Math.min(60, Math.max(1, value + delta));
    onChange(newVal);
  };

  return (
    <div className="flex flex-col items-center gap-1.5">
      <span className={`text-[10px] ${labelColor}`}>{label}</span>
      <div className="flex items-center gap-1">
        <button className="timer-btn" onClick={() => adjust(-1)}>
          <Minus className="w-3 h-3" />
        </button>
        <input
          type="number"
          min={1}
          max={60}
          value={value}
          onChange={(e) => {
            const raw = parseInt(e.target.value);
            if (!isNaN(raw)) {
              onChange(Math.min(60, Math.max(1, raw)));
            }
          }}
          onBlur={() => {
            if (value < 1) onChange(1);
            if (value > 60) onChange(60);
          }}
          className={inputClass}
        />
        <button className="timer-btn" onClick={() => adjust(1)}>
          <Plus className="w-3 h-3" />
        </button>
      </div>
      <span className={`text-[10px] ${valueColor} tabular-nums`}>{value} ثانية</span>
    </div>
  );
}

// ─── Main Page Component ────────────────────────────────────────────────────

export default function MeditationLoopPage() {
  const [state, setState] = useState<AppState>(loadState);
  const [phase, setPhase] = useState<Phase>("idle");
  const [remaining, setRemaining] = useState(0);
  const [loopCount, setLoopCount] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [silenceCurrentTime, setSilenceCurrentTime] = useState(0);
  const [musicCurrentTime, setMusicCurrentTime] = useState(0);
  const [azkarCurrentTime, setAzkarCurrentTime] = useState(0);
  const [filesRestored, setFilesRestored] = useState(false);

  const silenceAudioRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const azkarAudioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const jumpIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const phaseRef = useRef<Phase>("idle");
  const remainingRef = useRef(0);
  const loopCountRef = useRef(0);
  const isRunningRef = useRef(false);
  const isPausedRef = useRef(false);
  const stateRef = useRef(state);
  const handleStopRef = useRef<() => void>(() => {});

  // Sync refs
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    remainingRef.current = remaining;
  }, [remaining]);
  useEffect(() => {
    loopCountRef.current = loopCount;
  }, [loopCount]);
  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);
  useEffect(() => {
    isPausedRef.current = isPaused;
  }, [isPaused]);

  // ── Restore files from IndexedDB on mount ──
  useEffect(() => {
    (async () => {
      const currentState = stateRef.current;
      let needsUpdate = false;
      const newState = { ...currentState };

      for (const cat of PHASE_ORDER) {
        const files = currentState[cat].files;
        const restoredFiles: PlaylistItem[] = [];

        for (const f of files) {
          const blob = await loadFileFromDB(f.id);
          if (blob) {
            restoredFiles.push({ ...f, url: URL.createObjectURL(blob) });
          }
          needsUpdate = true;
        }

        newState[cat] = { ...newState[cat], files: restoredFiles };
      }

      if (needsUpdate) {
        setState(newState);
      }
      setFilesRestored(true);
    })();
  }, []);

  // ── Auto-save ──
  useEffect(() => {
    saveState(state);
  }, [state]);

  // ── Get audio ref for a category ──
  const getAudioRef = useCallback((category: CategoryKey) => {
    if (category === "silence") return silenceAudioRef;
    if (category === "music") return musicAudioRef;
    return azkarAudioRef;
  }, []);

  // ── Initialize audio elements (loop = true for seamless looping) ──
  useEffect(() => {
    if (!silenceAudioRef.current) {
      silenceAudioRef.current = new Audio();
      silenceAudioRef.current.preload = "auto";
      silenceAudioRef.current.loop = true;
    }
    if (!musicAudioRef.current) {
      musicAudioRef.current = new Audio();
      musicAudioRef.current.preload = "auto";
      musicAudioRef.current.loop = true;
    }
    if (!azkarAudioRef.current) {
      azkarAudioRef.current = new Audio();
      azkarAudioRef.current.preload = "auto";
      azkarAudioRef.current.loop = true;
    }
    return () => {
      silenceAudioRef.current?.pause();
      musicAudioRef.current?.pause();
      azkarAudioRef.current?.pause();
    };
  }, []);

  // ── Wake Lock ──
  const requestWakeLock = useCallback(async () => {
    if (!stateRef.current.wakeLock) return;
    try {
      if ("wakeLock" in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      /* ignore */
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch {
      /* ignore */
    }
  }, []);

  // ── Play audio with crossfade ──
  const playCategoryAudio = useCallback(
    (category: CategoryKey, seekPos?: number) => {
      const cat = stateRef.current[category];
      const audio = getAudioRef(category).current;
      if (!audio) return;
      if (cat.files.length === 0) return;

      const idx = Math.min(cat.currentIndex, cat.files.length - 1);
      const file = cat.files[idx];
      if (!file) return;

      const pos =
        seekPos !== undefined
          ? seekPos
          : file.seekPosition > 0 && file.seekPosition < file.duration
            ? file.seekPosition
            : cat.seekPosition > 0 && cat.seekPosition < file.duration
              ? cat.seekPosition
              : stateRef.current.timer.startFrom;

      const safePos = Math.min(pos, file.duration > 0 ? file.duration : 0);
      const targetVolume = (file.volume ?? cat.volume) / 100;
      const targetSpeed = file.speed ?? cat.speed;

      // Crossfade: fade out other playing audio, then fade in new audio
      const otherCategories: CategoryKey[] = PHASE_ORDER.filter(
        (c) => c !== category
      ) as CategoryKey[];

      otherCategories.forEach((c) => {
        const otherAudio = getAudioRef(c).current;
        if (otherAudio && !otherAudio.paused) {
          fadeAudioVolume(otherAudio, otherAudio.volume, 0, 180, () => {
            otherAudio.pause();
          });
        }
      });

      // Ensure loop is always on for seamless track looping
      audio.loop = true;

      const currentSrc = audio.src;
      const needsReload = !currentSrc || !currentSrc.includes(file.url);

      if (needsReload) {
        audio.src = file.url;
        audio.playbackRate = targetSpeed;
        audio.currentTime = safePos;
        audio.volume = 0;

        audio
          .play()
          .then(() => {
            fadeAudioVolume(audio, 0, targetVolume, 200);
            // Verify seek position took effect (fix for "gets lost" issue)
            if (Math.abs(audio.currentTime - safePos) > 1 && safePos > 0) {
              audio.currentTime = safePos;
            }
          })
          .catch(() => {
            audio.volume = targetVolume;
          });
      } else {
        audio.volume = 0;
        audio.currentTime = safePos;
        audio.playbackRate = targetSpeed;

        audio
          .play()
          .then(() => {
            fadeAudioVolume(audio, 0, targetVolume, 200);
            // Verify seek position took effect
            if (Math.abs(audio.currentTime - safePos) > 1 && safePos > 0) {
              audio.currentTime = safePos;
            }
          })
          .catch(() => {
            audio.volume = targetVolume;
          });
      }

      // Update media session - like one continuous music file
      if ("mediaSession" in navigator) {
        const categoryLabel =
          category === "silence" ? "صمت" : category === "music" ? "موسيقى" : "اذكار";
        const nextCat = getNextPhaseWithFiles(category, stateRef.current);
        const nextCatLabel = nextCat && nextCat !== category
          ? nextCat === "silence" ? "صمت" : nextCat === "music" ? "موسيقى" : "اذكار"
          : categoryLabel;
        navigator.mediaSession.metadata = new MediaMetadata({
          title: file.name || categoryLabel,
          artist: "تأمل Loop",
          album: `${categoryLabel} ← ${nextCatLabel}`,
        });
        navigator.mediaSession.playbackState = "playing";
      }
    },
    [getAudioRef]
  );

  // ── Preload next phase audio ──
  useEffect(() => {
    if (!isRunning) return;

    const nextCat = getNextPhaseWithFiles(phaseRef.current as CategoryKey, stateRef.current);
    if (!nextCat) return;

    const nextAudio = getAudioRef(nextCat).current;
    const nextCatState = stateRef.current[nextCat];

    if (nextAudio && nextCatState.files.length > 0) {
      const nextIdx = nextCatState.currentIndex;
      const nextFile = nextCatState.files[nextIdx];
      if (nextFile) {
        const currentSrc = nextAudio.src;
        if (!currentSrc || !currentSrc.includes(nextFile.url)) {
          nextAudio.src = nextFile.url;
          nextAudio.volume = (nextFile.volume ?? nextCatState.volume) / 100;
          nextAudio.playbackRate = nextFile.speed ?? nextCatState.speed;
          const seekPos =
            nextFile.seekPosition > 0 && nextFile.seekPosition < nextFile.duration
              ? nextFile.seekPosition
              : 0;
          nextAudio.currentTime = seekPos;
        }
      }
    }
  }, [phase, isRunning, getAudioRef]);

  // ── Switch Phase (dynamic - skips empty categories) ──
  const switchPhase = useCallback(() => {
    const currentPhase = phaseRef.current;
    if (currentPhase === "idle") return;

    const currentCat = currentPhase as CategoryKey;
    const st = stateRef.current;

    // ── Save current position before switching ──
    const currentAudio = getAudioRef(currentCat).current;
    if (currentAudio && !currentAudio.paused) {
      const currentTime = currentAudio.currentTime;
      const currentCatState = st[currentCat];
      const currentIdx = currentCatState.currentIndex;
      const currentFile = currentCatState.files[currentIdx];
      if (currentFile) {
        // Save position to the file's seekPosition
        setState((prev) => {
          const cat = prev[currentCat];
          const newFiles = [...cat.files];
          if (newFiles[currentIdx]) {
            newFiles[currentIdx] = { ...newFiles[currentIdx], seekPosition: currentTime };
          }
          return { ...prev, [currentCat]: { ...cat, seekPosition: currentTime, files: newFiles } };
        });
        stateRef.current = {
          ...stateRef.current,
          [currentCat]: {
            ...stateRef.current[currentCat],
            seekPosition: currentTime,
            files: stateRef.current[currentCat].files.map((f, i) =>
              i === currentIdx ? { ...f, seekPosition: currentTime } : f
            ),
          },
        };
      }
    }

    // Get next phase that has files
    const nextCat = getNextPhaseWithFiles(currentCat, st);
    if (!nextCat) return;

    // Count loops when wrapping around
    const nextIdx = PHASE_ORDER.indexOf(nextCat);
    const currentIdx2 = PHASE_ORDER.indexOf(currentCat);
    if (nextIdx <= currentIdx2) {
      setLoopCount((prev) => prev + 1);
      loopCountRef.current += 1;
    }

    // Handle auto-change for next category - DON'T advance index, play the selected file
    const nextCatState = stateRef.current[nextCat];
    let newSeek: number | undefined;
    const newIndex = nextCatState.currentIndex; // Keep the user-selected file

    // Resume from where that file last stopped
    const nextFile = nextCatState.files[newIndex];
    if (nextFile && nextFile.seekPosition > 0 && nextFile.seekPosition < nextFile.duration) {
      newSeek = nextFile.seekPosition;
    } else {
      newSeek = 0;
    }

    // Update state
    setState((prev) => ({
      ...prev,
      [nextCat]: {
        ...prev[nextCat],
        currentIndex: newIndex,
        seekPosition: newSeek ?? prev[nextCat].seekPosition,
      },
    }));

    stateRef.current = {
      ...stateRef.current,
      [nextCat]: {
        ...stateRef.current[nextCat],
        currentIndex: newIndex,
        seekPosition: newSeek ?? stateRef.current[nextCat].seekPosition,
      },
    };

    // Switch phase
    setPhase(nextCat);
    phaseRef.current = nextCat;

    const dur = st.timer[DURATION_MAP[nextCat]];
    setRemaining(dur);
    remainingRef.current = dur;

    playCategoryAudio(nextCat, newSeek);
  }, [playCategoryAudio, getAudioRef]);

  // ── Timer Tick ──
  useEffect(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    if (isRunning && !isPaused) {
      timerRef.current = setInterval(() => {
        if (isPausedRef.current) return;
        const rem = remainingRef.current - 1;
        if (rem <= 0) {
          remainingRef.current = 0;
          setRemaining(0);
          switchPhase();
        } else {
          remainingRef.current = rem;
          setRemaining(rem);
        }
      }, 1000);
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isRunning, isPaused, switchPhase]);

  // ── Jump Interval ──
  useEffect(() => {
    if (jumpIntervalRef.current) {
      clearInterval(jumpIntervalRef.current);
      jumpIntervalRef.current = null;
    }

    if (isRunning && !isPaused && state.autoChange.enabled && state.autoChange.jumpInterval > 0) {
      jumpIntervalRef.current = setInterval(() => {
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (!audio) return;

        const cat = stateRef.current[currentPhase];
        const jump = stateRef.current.autoChange.jumpInterval;
        const newPos = audio.currentTime + jump;
        const currentFile = cat.files[cat.currentIndex];

        if (currentFile && newPos >= currentFile.duration) {
          audio.currentTime = 0;
        } else {
          audio.currentTime = newPos;
        }

        setState((prev) => ({
          ...prev,
          [currentPhase]: { ...prev[currentPhase], seekPosition: audio.currentTime },
        }));
      }, state.autoChange.jumpInterval * 1000);
    }

    return () => {
      if (jumpIntervalRef.current) clearInterval(jumpIntervalRef.current);
    };
  }, [isRunning, isPaused, state.autoChange.enabled, state.autoChange.jumpInterval, getAudioRef]);

  // ── Save audio positions periodically (sync stateRef for reliable resume) ──
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      const currentPhase = phaseRef.current as CategoryKey;
      const audio = getAudioRef(currentPhase).current;
      if (audio && !audio.paused) {
        const currentTime = audio.currentTime;
        const idx = stateRef.current[currentPhase].currentIndex;
        setState((prev) => {
          const cat = prev[currentPhase];
          const newFiles = [...cat.files];
          if (newFiles[idx]) {
            newFiles[idx] = { ...newFiles[idx], seekPosition: currentTime };
          }
          return { ...prev, [currentPhase]: { ...cat, seekPosition: currentTime, files: newFiles } };
        });
        // Sync stateRef immediately to prevent "gets lost" on resume
        stateRef.current = {
          ...stateRef.current,
          [currentPhase]: {
            ...stateRef.current[currentPhase],
            seekPosition: currentTime,
            files: stateRef.current[currentPhase].files.map((f, i) =>
              i === idx ? { ...f, seekPosition: currentTime } : f
            ),
          },
        };
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning, getAudioRef]);

  // ── Update audio time display ──
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      if (silenceAudioRef.current && !silenceAudioRef.current.paused)
        setSilenceCurrentTime(silenceAudioRef.current.currentTime);
      if (musicAudioRef.current && !musicAudioRef.current.paused)
        setMusicCurrentTime(musicAudioRef.current.currentTime);
      if (azkarAudioRef.current && !azkarAudioRef.current.paused)
        setAzkarCurrentTime(azkarAudioRef.current.currentTime);
    }, 250);
    return () => clearInterval(interval);
  }, [isRunning]);

  // ── Handle audio events: error recovery + stall recovery ──
  // With audio.loop = true, "ended" events won't fire (browser loops automatically)
  // But we still need error/stall recovery for when audio glitches mid-playback
  useEffect(() => {
    // Handle audio errors (load failure, corrupt file, etc.): restart from beginning
    const handleError = (category: CategoryKey) => {
      const audio = getAudioRef(category).current;
      if (!audio || !isRunningRef.current) return;
      // Only restart if we were playing this category's audio
      if (phaseRef.current !== category) return;

      const cat = stateRef.current[category];
      const file = cat.files[cat.currentIndex];
      if (!file) return;

      // Wait a moment then reload and restart from beginning
      setTimeout(() => {
        if (!isRunningRef.current) return;
        try {
          audio.currentTime = 0;
          audio.load();
          audio.loop = true;
          audio.play().catch(() => {});
        } catch {
          // If reload also fails, try again after longer delay
          setTimeout(() => {
            if (!isRunningRef.current) return;
            audio.load();
            audio.loop = true;
            audio.play().catch(() => {});
          }, 1000);
        }
      }, 300);
    };

    // Handle stalled audio (buffer underrun, network issues): wait then restart
    const stalledTimers: Record<string, ReturnType<typeof setTimeout> | null> = {};

    const handleStalled = (category: CategoryKey) => {
      const audio = getAudioRef(category).current;
      if (!audio || !isRunningRef.current) return;
      if (phaseRef.current !== category) return;

      // If stalled for more than 3 seconds, try to recover
      if (stalledTimers[category]) clearTimeout(stalledTimers[category]!);
      stalledTimers[category] = setTimeout(() => {
        if (!isRunningRef.current || phaseRef.current !== category) return;
        if (audio.paused && isRunningRef.current && !isPausedRef.current) {
          // Audio stalled and paused unexpectedly - try to restart
          audio.load();
          audio.loop = true;
          audio.play().catch(() => {});
        }
        stalledTimers[category] = null;
      }, 3000);
    };

    const handleWaiting = (category: CategoryKey) => {
      const audio = getAudioRef(category).current;
      if (!audio || !isRunningRef.current) return;
      if (phaseRef.current !== category) return;

      // If waiting for data for more than 5 seconds, restart
      if (stalledTimers[category]) clearTimeout(stalledTimers[category]!);
      stalledTimers[category] = setTimeout(() => {
        if (!isRunningRef.current || phaseRef.current !== category) return;
        if (audio.paused) {
          audio.load();
          audio.loop = true;
          audio.play().catch(() => {});
        }
        stalledTimers[category] = null;
      }, 5000);
    };

    // Fallback: if loop somehow fails (ended event fires), restart manually
    const handleEnded = (category: CategoryKey) => {
      const audio = getAudioRef(category).current;
      if (!audio || !isRunningRef.current) return;
      if (phaseRef.current !== category) return;

      audio.currentTime = 0;
      audio.loop = true;
      audio.play().catch(() => {});
    };

    const onSilenceError = () => handleError("silence");
    const onMusicError = () => handleError("music");
    const onAzkarError = () => handleError("azkar");
    const onSilenceStalled = () => handleStalled("silence");
    const onMusicStalled = () => handleStalled("music");
    const onAzkarStalled = () => handleStalled("azkar");
    const onSilenceWaiting = () => handleWaiting("silence");
    const onMusicWaiting = () => handleWaiting("music");
    const onAzkarWaiting = () => handleWaiting("azkar");
    const onSilenceEnded = () => handleEnded("silence");
    const onMusicEnded = () => handleEnded("music");
    const onAzkarEnded = () => handleEnded("azkar");

    silenceAudioRef.current?.addEventListener("error", onSilenceError);
    musicAudioRef.current?.addEventListener("error", onMusicError);
    azkarAudioRef.current?.addEventListener("error", onAzkarError);
    silenceAudioRef.current?.addEventListener("stalled", onSilenceStalled);
    musicAudioRef.current?.addEventListener("stalled", onMusicStalled);
    azkarAudioRef.current?.addEventListener("stalled", onAzkarStalled);
    silenceAudioRef.current?.addEventListener("waiting", onSilenceWaiting);
    musicAudioRef.current?.addEventListener("waiting", onMusicWaiting);
    azkarAudioRef.current?.addEventListener("waiting", onAzkarWaiting);
    silenceAudioRef.current?.addEventListener("ended", onSilenceEnded);
    musicAudioRef.current?.addEventListener("ended", onMusicEnded);
    azkarAudioRef.current?.addEventListener("ended", onAzkarEnded);

    return () => {
      silenceAudioRef.current?.removeEventListener("error", onSilenceError);
      musicAudioRef.current?.removeEventListener("error", onMusicError);
      azkarAudioRef.current?.removeEventListener("error", onAzkarError);
      silenceAudioRef.current?.removeEventListener("stalled", onSilenceStalled);
      musicAudioRef.current?.removeEventListener("stalled", onMusicStalled);
      azkarAudioRef.current?.removeEventListener("stalled", onAzkarStalled);
      silenceAudioRef.current?.removeEventListener("waiting", onSilenceWaiting);
      musicAudioRef.current?.removeEventListener("waiting", onMusicWaiting);
      azkarAudioRef.current?.removeEventListener("waiting", onAzkarWaiting);
      silenceAudioRef.current?.removeEventListener("ended", onSilenceEnded);
      musicAudioRef.current?.removeEventListener("ended", onMusicEnded);
      azkarAudioRef.current?.removeEventListener("ended", onAzkarEnded);
      Object.values(stalledTimers).forEach((t) => { if (t) clearTimeout(t); });
    };
  }, [getAudioRef]);

  // ── Media Session - Full external control ──
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    // Play = resume from pause, or start if idle
    navigator.mediaSession.setActionHandler("play", () => {
      if (!isRunningRef.current) {
        // Start the whole session
        const firstPhase = getFirstPhaseWithFiles(stateRef.current);
        if (firstPhase) {
          setIsRunning(true);
          isRunningRef.current = true;
          setIsPaused(false);
          isPausedRef.current = false;
          setPhase(firstPhase);
          phaseRef.current = firstPhase;
          const dur = stateRef.current.timer[DURATION_MAP[firstPhase]];
          setRemaining(dur);
          remainingRef.current = dur;
          playCategoryAudio(firstPhase);
        }
      } else if (isPausedRef.current) {
        setIsPaused(false);
        isPausedRef.current = false;
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (audio) audio.play().catch(() => {});
      }
    });

    // Pause = pause current playback
    navigator.mediaSession.setActionHandler("pause", () => {
      if (isRunningRef.current && !isPausedRef.current) {
        setIsPaused(true);
        isPausedRef.current = true;
        // Save position before pausing
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (audio && !audio.paused) {
          const currentTime = audio.currentTime;
          setState((prev) => {
            const cat = prev[currentPhase];
            const idx = cat.currentIndex;
            const newFiles = [...cat.files];
            if (newFiles[idx])
              newFiles[idx] = { ...newFiles[idx], seekPosition: currentTime };
            return { ...prev, [currentPhase]: { ...cat, files: newFiles, seekPosition: currentTime } };
          });
        }
        silenceAudioRef.current?.pause();
        musicAudioRef.current?.pause();
        azkarAudioRef.current?.pause();
      }
    });

    // Stop = stop everything
    navigator.mediaSession.setActionHandler("stop", () => {
      if (isRunningRef.current) {
        handleStopRef.current();
      }
    });

    // Next track = skip to next phase
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      if (isRunningRef.current) {
        switchPhase();
      }
    });

    // Previous track = restart current phase from beginning
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      if (isRunningRef.current) {
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (audio) {
          audio.currentTime = 0;
        }
        // Reset timer for current phase
        const dur = stateRef.current.timer[DURATION_MAP[currentPhase]];
        setRemaining(dur);
        remainingRef.current = dur;
      }
    });

    // Seek forward = +10 seconds
    navigator.mediaSession.setActionHandler("seekforward", () => {
      if (isRunningRef.current) {
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (audio && audio.duration) {
          audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
        }
      }
    });

    // Seek backward = -10 seconds
    navigator.mediaSession.setActionHandler("seekbackward", () => {
      if (isRunningRef.current) {
        const currentPhase = phaseRef.current as CategoryKey;
        const audio = getAudioRef(currentPhase).current;
        if (audio) {
          audio.currentTime = Math.max(0, audio.currentTime - 10);
        }
      }
    });

    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("stop", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("seekforward", null);
      navigator.mediaSession.setActionHandler("seekbackward", null);
    };
  }, [getAudioRef, playCategoryAudio, switchPhase]);

  // ── Keyboard shortcuts - Control the whole program as one unit ──
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't intercept if user is typing in an input field
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;

      switch (e.code) {
        case "Space": {
          e.preventDefault();
          if (!isRunningRef.current) {
            // Start the whole session
            const firstPhase = getFirstPhaseWithFiles(stateRef.current);
            if (firstPhase) {
              setIsRunning(true);
              isRunningRef.current = true;
              setIsPaused(false);
              isPausedRef.current = false;
              setPhase(firstPhase);
              phaseRef.current = firstPhase;
              const dur = stateRef.current.timer[DURATION_MAP[firstPhase]];
              setRemaining(dur);
              remainingRef.current = dur;
              playCategoryAudio(firstPhase);
            }
          } else if (isPausedRef.current) {
            // Resume
            setIsPaused(false);
            isPausedRef.current = false;
            const currentPhase = phaseRef.current as CategoryKey;
            const audio = getAudioRef(currentPhase).current;
            if (audio && audio.src) audio.play().catch(() => {});
          } else {
            // Pause
            setIsPaused(true);
            isPausedRef.current = true;
            const currentPhase = phaseRef.current as CategoryKey;
            const audio = getAudioRef(currentPhase).current;
            if (audio && !audio.paused) {
              const currentTime = audio.currentTime;
              setState((prev) => {
                const cat = prev[currentPhase];
                const idx = cat.currentIndex;
                const newFiles = [...cat.files];
                if (newFiles[idx])
                  newFiles[idx] = { ...newFiles[idx], seekPosition: currentTime };
                return { ...prev, [currentPhase]: { ...cat, files: newFiles, seekPosition: currentTime } };
              });
            }
            silenceAudioRef.current?.pause();
            musicAudioRef.current?.pause();
            azkarAudioRef.current?.pause();
          }
          break;
        }
        case "Escape": {
          e.preventDefault();
          if (isRunningRef.current) {
            handleStopRef.current();
          }
          break;
        }
        case "ArrowRight": {
          e.preventDefault();
          if (isRunningRef.current) {
            const currentPhase = phaseRef.current as CategoryKey;
            const audio = getAudioRef(currentPhase).current;
            if (audio && audio.duration) {
              audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
            }
          }
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          if (isRunningRef.current) {
            const currentPhase = phaseRef.current as CategoryKey;
            const audio = getAudioRef(currentPhase).current;
            if (audio) {
              audio.currentTime = Math.max(0, audio.currentTime - 10);
            }
          }
          break;
        }
        case "KeyN": {
          // N = next phase
          if (isRunningRef.current) {
            switchPhase();
          }
          break;
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [getAudioRef, playCategoryAudio, switchPhase]);

  // ── Controls ──
  const handleStart = useCallback(async () => {
    const st = stateRef.current;
    const firstPhase = getFirstPhaseWithFiles(st);
    if (!firstPhase) return; // No files at all

    await requestWakeLock();
    setIsRunning(true);
    isRunningRef.current = true;
    setIsPaused(false);
    isPausedRef.current = false;
    setLoopCount(0);
    loopCountRef.current = 0;

    setPhase(firstPhase);
    phaseRef.current = firstPhase;
    const dur = st.timer[DURATION_MAP[firstPhase]];
    setRemaining(dur);
    remainingRef.current = dur;
    playCategoryAudio(firstPhase);
  }, [playCategoryAudio, requestWakeLock]);

  const handlePause = useCallback(() => {
    if (isPaused) {
      setIsPaused(false);
      isPausedRef.current = false;
      const currentPhase = phaseRef.current as CategoryKey;
      const audio = getAudioRef(currentPhase).current;
      if (audio && audio.src) {
        audio.loop = true;
        audio.play().catch(() => {});
      }
    } else {
      setIsPaused(true);
      isPausedRef.current = true;
      const currentPhase = phaseRef.current as CategoryKey;
      const audio = getAudioRef(currentPhase).current;
      if (audio && audio.src) {
        const currentTime = audio.currentTime;
        setState((prev) => {
          const cat = prev[currentPhase];
          const idx = cat.currentIndex;
          const newFiles = [...cat.files];
          if (newFiles[idx])
            newFiles[idx] = { ...newFiles[idx], seekPosition: currentTime };
          return { ...prev, [currentPhase]: { ...cat, files: newFiles, seekPosition: currentTime } };
        });
        stateRef.current = {
          ...stateRef.current,
          [currentPhase]: {
            ...stateRef.current[currentPhase],
            seekPosition: currentTime,
            files: stateRef.current[currentPhase].files.map((f, i) =>
              i === stateRef.current[currentPhase].currentIndex ? { ...f, seekPosition: currentTime } : f
            ),
          },
        };
      }
      silenceAudioRef.current?.pause();
      musicAudioRef.current?.pause();
      azkarAudioRef.current?.pause();
    }
  }, [isPaused, getAudioRef]);

  const handleStop = useCallback(async () => {
    const currentPhase = phaseRef.current as CategoryKey;
    const audio = getAudioRef(currentPhase).current;
    if (audio && audio.src) {
      const currentTime = audio.currentTime;
      setState((prev) => {
        const cat = prev[currentPhase];
        const idx = cat.currentIndex;
        const newFiles = [...cat.files];
        if (newFiles[idx])
          newFiles[idx] = { ...newFiles[idx], seekPosition: currentTime };
        return { ...prev, [currentPhase]: { ...cat, files: newFiles, seekPosition: currentTime } };
      });
      // Sync stateRef immediately for reliable resume
      stateRef.current = {
        ...stateRef.current,
        [currentPhase]: {
          ...stateRef.current[currentPhase],
          seekPosition: currentTime,
          files: stateRef.current[currentPhase].files.map((f, i) =>
            i === stateRef.current[currentPhase].currentIndex ? { ...f, seekPosition: currentTime } : f
          ),
        },
      };
    }

    setIsRunning(false);
    isRunningRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setPhase("idle");
    phaseRef.current = "idle";
    setRemaining(0);
    remainingRef.current = 0;

    silenceAudioRef.current?.pause();
    musicAudioRef.current?.pause();
    azkarAudioRef.current?.pause();

    await releaseWakeLock();
  }, [releaseWakeLock, getAudioRef]);

  // Keep ref in sync so Media Session can call it
  useEffect(() => { handleStopRef.current = handleStop; }, [handleStop]);

  // ── Seek ──
  const handleSeek = useCallback(
    (category: CategoryKey, time: number) => {
      const audio = getAudioRef(category).current;

      setState((prev) => {
        const cat = prev[category];
        const idx = cat.currentIndex;
        const newFiles = [...cat.files];
        if (newFiles[idx]) newFiles[idx] = { ...newFiles[idx], seekPosition: time };
        return { ...prev, [category]: { ...cat, seekPosition: time, files: newFiles } };
      });

      stateRef.current = {
        ...stateRef.current,
        [category]: { ...stateRef.current[category], seekPosition: time },
      };

      if (audio && audio.src && phaseRef.current === category && isRunningRef.current) {
        audio.currentTime = time;
      }
    },
    [getAudioRef]
  );

  // ── File Upload (with IndexedDB persistence) ──
  const handleFileUpload = useCallback((category: CategoryKey, fileList: FileList) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("audio/"));
    const newItems: PlaylistItem[] = [];
    let loadedCount = 0;

    files.forEach((file) => {
      const url = URL.createObjectURL(file);
      const id = generateId();
      const tempAudio = new Audio();
      tempAudio.src = url;
      tempAudio.preload = "auto";

      const onDone = (duration: number) => {
        newItems.push({
          id,
          name: file.name.replace(/\.[^/.]+$/, ""),
          url,
          duration,
          volume: 80,
          speed: 1,
          seekPosition: 0,
        });
        // Save file blob to IndexedDB for persistence
        saveFileToDB(id, file);
        loadedCount++;
        if (loadedCount === files.length) {
          setState((prev) => ({
            ...prev,
            [category]: { ...prev[category], files: [...prev[category].files, ...newItems] },
          }));
        }
      };

      tempAudio.addEventListener("loadedmetadata", () => onDone(tempAudio.duration || 0), {
        once: true,
      });
      tempAudio.addEventListener("error", () => onDone(0), { once: true });
    });
  }, []);

  const removeFile = useCallback(
    (category: CategoryKey, index: number) => {
      setState((prev) => {
        const cat = prev[category];
        const file = cat.files[index];
        if (file) {
          URL.revokeObjectURL(file.url);
          deleteFileFromDB(file.id);
        }
        const newFiles = cat.files.filter((_, i) => i !== index);
        const newIndex =
          cat.currentIndex >= newFiles.length
            ? Math.max(0, newFiles.length - 1)
            : cat.currentIndex;
        return { ...prev, [category]: { ...cat, files: newFiles, currentIndex: newIndex } };
      });
    },
    []
  );

  const selectFile = useCallback((category: CategoryKey, index: number) => {
    setState((prev) => ({
      ...prev,
      [category]: { ...prev[category], currentIndex: index },
    }));

    // If currently running this category, switch playback to selected file only
    if (isRunningRef.current && phaseRef.current === category) {
      const cat = stateRef.current[category];
      const file = cat.files[index];
      if (file) {
        const audio = getAudioRef(category).current;
        if (audio) {
          audio.loop = true;
          audio.src = file.url;
          audio.volume = (file.volume ?? cat.volume) / 100;
          audio.playbackRate = file.speed ?? cat.speed;
          audio.currentTime = file.seekPosition || 0;
          audio.play().catch(() => {});
        }
      }
    }
  }, [getAudioRef]);

  // ── Per-file handlers ──
  const handleFileVolumeChange = useCallback(
    (category: CategoryKey, fileIndex: number, volume: number) => {
      setState((prev) => {
        const cat = prev[category];
        const newFiles = [...cat.files];
        if (newFiles[fileIndex]) newFiles[fileIndex] = { ...newFiles[fileIndex], volume };
        return { ...prev, [category]: { ...cat, files: newFiles } };
      });

      const audio = getAudioRef(category).current;
      if (
        audio &&
        phaseRef.current === category &&
        isRunningRef.current &&
        stateRef.current[category].currentIndex === fileIndex
      ) {
        audio.volume = volume / 100;
      }
    },
    [getAudioRef]
  );

  const handleFileSpeedChange = useCallback(
    (category: CategoryKey, fileIndex: number, speed: number) => {
      setState((prev) => {
        const cat = prev[category];
        const newFiles = [...cat.files];
        if (newFiles[fileIndex]) newFiles[fileIndex] = { ...newFiles[fileIndex], speed };
        return { ...prev, [category]: { ...cat, files: newFiles } };
      });

      const audio = getAudioRef(category).current;
      if (
        audio &&
        phaseRef.current === category &&
        isRunningRef.current &&
        stateRef.current[category].currentIndex === fileIndex
      ) {
        audio.playbackRate = speed;
      }
    },
    [getAudioRef]
  );

  // ── Computed ──
  const silenceDuration = state.silence.files[state.silence.currentIndex]?.duration || 0;
  const musicDuration = state.music.files[state.music.currentIndex]?.duration || 0;
  const azkarDuration = state.azkar.files[state.azkar.currentIndex]?.duration || 0;
  const silenceSeekTime =
    phase === "silence" && isRunning ? silenceCurrentTime : state.silence.seekPosition;
  const musicSeekTime =
    phase === "music" && isRunning ? musicCurrentTime : state.music.seekPosition;
  const azkarSeekTime =
    phase === "azkar" && isRunning ? azkarCurrentTime : state.azkar.seekPosition;
  const totalForTimer =
    phase !== "idle" ? state.timer[DURATION_MAP[phase as CategoryKey]] : state.timer.silenceDuration;

  return (
    <div className="min-h-screen meditation-bg flex flex-col page-enter">
      <div className="max-w-md mx-auto w-full px-4 py-8 flex-1">
        {/* ── Header ── */}
        <div className="text-center mb-8">
          <h1 className="text-2xl font-light tracking-wide text-[#ddd6cc]/50">
            تأمل{" "}
            <span className="text-[#c8a87c]/70 font-normal">Loop</span>
          </h1>
          <p className="text-[11px] text-[#ddd6cc]/15 mt-1.5 tracking-[0.2em]">
            صمت · موسيقى · اذكار
          </p>
        </div>

        {/* ── Circular Timer ── */}
        <div className="flex justify-center mb-8">
          <CircularTimer
            remaining={remaining}
            total={totalForTimer}
            phase={phase}
            loopCount={loopCount}
          />
        </div>

        {/* ── Main Panel ── */}
        <div className="main-card p-5 space-y-4">
          {/* ── Category Sections ── */}
          <CategorySection
            title="فترة الصمت"
            icon={Timer}
            category="silence"
            state={state.silence}
            isActive={phase === "silence"}
            isRunning={isRunning}
            onFileUpload={(fl) => handleFileUpload("silence", fl)}
            removeFile={(idx) => removeFile("silence", idx)}
            selectFile={(idx) => selectFile("silence", idx)}
            handleFileVolumeChange={(idx, v) => handleFileVolumeChange("silence", idx, v)}
            handleFileSpeedChange={(idx, s) => handleFileSpeedChange("silence", idx, s)}
            seekTime={silenceSeekTime}
            duration={silenceDuration}
            onSeek={(t) => handleSeek("silence", t)}
            sliderColor="violet"
          />

          <CategorySection
            title="فترة الموسيقى"
            icon={Music}
            category="music"
            state={state.music}
            isActive={phase === "music"}
            isRunning={isRunning}
            onFileUpload={(fl) => handleFileUpload("music", fl)}
            removeFile={(idx) => removeFile("music", idx)}
            selectFile={(idx) => selectFile("music", idx)}
            handleFileVolumeChange={(idx, v) => handleFileVolumeChange("music", idx, v)}
            handleFileSpeedChange={(idx, s) => handleFileSpeedChange("music", idx, s)}
            seekTime={musicSeekTime}
            duration={musicDuration}
            onSeek={(t) => handleSeek("music", t)}
            sliderColor="emerald"
          />

          <CategorySection
            title="فترة الاذكار"
            icon={BookOpen}
            category="azkar"
            state={state.azkar}
            isActive={phase === "azkar"}
            isRunning={isRunning}
            onFileUpload={(fl) => handleFileUpload("azkar", fl)}
            removeFile={(idx) => removeFile("azkar", idx)}
            selectFile={(idx) => selectFile("azkar", idx)}
            handleFileVolumeChange={(idx, v) => handleFileVolumeChange("azkar", idx, v)}
            handleFileSpeedChange={(idx, s) => handleFileSpeedChange("azkar", idx, s)}
            seekTime={azkarSeekTime}
            duration={azkarDuration}
            onSeek={(t) => handleSeek("azkar", t)}
            sliderColor="amber"
          />

          {/* ── Timer Settings ── */}
          <section className="category-card p-3.5 space-y-3 border border-[#ddd6cc]/[0.04]">
            <div className="flex items-center gap-2.5">
              <Timer className="w-4 h-4 text-[#c8a87c]/30" />
              <span className="text-[11px] text-[#ddd6cc]/25 tracking-wide">التايمر</span>
            </div>
            <div className="grid grid-cols-3 gap-4">
              <TimerInput
                label="صمت"
                value={state.timer.silenceDuration}
                onChange={(v) =>
                  setState((prev) => ({ ...prev, timer: { ...prev.timer, silenceDuration: v } }))
                }
                color="silence"
              />
              <TimerInput
                label="موسيقى"
                value={state.timer.musicDuration}
                onChange={(v) =>
                  setState((prev) => ({ ...prev, timer: { ...prev.timer, musicDuration: v } }))
                }
                color="music"
              />
              <TimerInput
                label="اذكار"
                value={state.timer.azkarDuration}
                onChange={(v) =>
                  setState((prev) => ({ ...prev, timer: { ...prev.timer, azkarDuration: v } }))
                }
                color="azkar"
              />
            </div>
          </section>

          {/* ── Action Buttons ── */}
          <div className="flex items-center justify-center gap-2 pt-1">
            {!isRunning ? (
              <Button
                size="lg"
                className={`rounded-full px-12 h-12 gap-2.5 transition-all duration-300 ${
                  hasAnyFiles(state)
                    ? "bg-[#c8a87c]/10 hover:bg-[#c8a87c]/15 text-[#c8a87c]/70 hover:text-[#c8a87c]/90 border border-[#c8a87c]/10 hover:border-[#c8a87c]/15"
                    : "bg-[#ddd6cc]/[0.03] text-[#ddd6cc]/20 border border-[#ddd6cc]/[0.03] cursor-not-allowed"
                }`}
                onClick={hasAnyFiles(state) ? handleStart : undefined}
              >
                <Play className="w-4.5 h-4.5" />
                ابدأ
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="rounded-full h-10 w-10 p-0 text-[#ddd6cc]/25 hover:text-[#ddd6cc]/45 hover:bg-[#ddd6cc]/[0.03] border border-[#ddd6cc]/[0.03]"
                  onClick={() => {
                    const currentPhase = phaseRef.current as CategoryKey;
                    const audio = getAudioRef(currentPhase).current;
                    if (audio) {
                      audio.currentTime = 0;
                    }
                    const dur = stateRef.current.timer[DURATION_MAP[currentPhase]];
                    setRemaining(dur);
                    remainingRef.current = dur;
                  }}
                  title="إعادة المرحلة"
                >
                  <SkipBack className="w-4 h-4" />
                </Button>
                <Button
                  size="lg"
                  variant="ghost"
                  className={`rounded-full h-12 px-6 gap-2 transition-all duration-300 ${
                    isPaused
                      ? "bg-[#6bb89a]/10 text-[#6bb89a]/70 hover:bg-[#6bb89a]/15 border border-[#6bb89a]/10"
                      : "bg-[#ddd6cc]/[0.03] text-[#ddd6cc]/35 hover:text-[#ddd6cc]/55 border border-[#ddd6cc]/[0.03]"
                  }`}
                  onClick={handlePause}
                >
                  {isPaused ? (
                    <>
                      <Play className="w-4 h-4" />
                      استمر
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4" />
                      وقف
                    </>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="rounded-full h-10 w-10 p-0 text-[#ddd6cc]/25 hover:text-[#ddd6cc]/45 hover:bg-[#ddd6cc]/[0.03] border border-[#ddd6cc]/[0.03]"
                  onClick={switchPhase}
                  title="المرحلة التالية"
                >
                  <SkipForward className="w-4 h-4" />
                </Button>
                <Button
                  size="lg"
                  variant="ghost"
                  className="rounded-full h-12 px-6 gap-2 bg-[#c75050]/[0.06] text-[#c75050]/45 hover:bg-[#c75050]/10 border border-[#c75050]/[0.06] transition-all duration-300"
                  onClick={handleStop}
                >
                  <Square className="w-4 h-4" />
                  إيقاف
                </Button>
              </>
            )}
          </div>

          {/* ── Keyboard Shortcuts Hint ── */}
          {isRunning && (
            <div className="text-center pt-1">
              <span className="text-[9px] text-[#ddd6cc]/10 tracking-wider">
                مسافة: وقف/استمر · ESC: إيقاف · ←→: تقديم · N: التالي
              </span>
            </div>
          )}

          {/* ── Phase Indicator ── */}
          {isRunning && (
            <div className="flex items-center justify-center gap-2 pt-0.5">
              <div
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-[11px] ${
                  phase === "silence"
                    ? "text-[#b8a5d8]/50"
                    : phase === "music"
                      ? "text-[#8ac4ad]/50"
                      : "text-[#d9af8a]/50"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full phase-dot ${
                    phase === "silence"
                      ? "bg-[#a78bca]"
                      : phase === "music"
                        ? "bg-[#6bb89a]"
                        : "bg-[#c9976a]"
                  }`}
                />
                <span>
                  {phase === "silence" ? "صمت" : phase === "music" ? "موسيقى" : "اذكار"}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* ── Bottom Settings ── */}
        <div className="mt-5 px-4">
          <div className="flex items-center justify-center gap-8">
            <div className="flex items-center gap-2">
              {state.wakeLock ? (
                <Lock className="w-3.5 h-3.5 text-[#c8a87c]/20" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-[#ddd6cc]/10" />
              )}
              <span className="text-[10px] text-[#ddd6cc]/20">الشاشة</span>
              <Switch
                checked={state.wakeLock}
                onCheckedChange={(checked) => {
                  setState((prev) => ({ ...prev, wakeLock: checked }));
                  if (checked && isRunning) requestWakeLock();
                  else releaseWakeLock();
                }}
              />
            </div>
            <div className="flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-[#c8a87c]/20" />
              <span className="text-[10px] text-[#ddd6cc]/20">الخلفية</span>
              <Switch
                checked={state.backgroundMode}
                onCheckedChange={(checked) =>
                  setState((prev) => ({ ...prev, backgroundMode: checked }))
                }
              />
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <footer className="mt-8 text-center pb-4">
          <p className="text-[9px] text-[#ddd6cc]/8 tracking-[0.3em]">تأمل LOOP</p>
        </footer>
      </div>
    </div>
  );
}
