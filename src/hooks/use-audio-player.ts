"use client"

import { useCallback, useEffect, useRef, useState } from "react"

export interface AudioTrack {
  id: string
  name: string
  file: File | null
  url: string
  duration: number
  playDuration: number // how many seconds this track should play before auto-switching
  volume: number
  speed: number
  seekPosition: number // last known position for resuming - ALWAYS saved
  stepInterval: number // auto-advance every N seconds (0 = disabled)
}

export type PlaylistMode = "sequential" | "loop" | "single"

const STORAGE_KEY = "audio-player-state-v4"

function generateId() {
  return `track-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

function createEmptyTrack(_index: number): AudioTrack {
  return {
    id: generateId(),
    name: "",
    file: null,
    url: "",
    duration: 0,
    playDuration: 30,
    volume: 80,
    speed: 1,
    seekPosition: 0,
    stepInterval: 0,
  }
}

function loadSavedState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved) {
      return JSON.parse(saved)
    }
  } catch {
    // ignore
  }
  return null
}

export function useAudioPlayer() {
  const [tracks, setTracks] = useState<AudioTrack[]>(() => {
    const saved = loadSavedState()
    if (saved?.tracks) {
      return saved.tracks.map((t: AudioTrack, i: number) => ({
        ...createEmptyTrack(i),
        playDuration: t.playDuration ?? 30,
        volume: t.volume ?? 80,
        speed: t.speed ?? 1,
        seekPosition: t.seekPosition ?? t.currentTime ?? 0,
        stepInterval: t.stepInterval ?? 0,
      }))
    }
    return [createEmptyTrack(0), createEmptyTrack(1), createEmptyTrack(2), createEmptyTrack(3)]
  })

  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(() => {
    const saved = loadSavedState()
    return saved?.currentTrackIndex ?? -1
  })

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [playlistMode, setPlaylistMode] = useState<PlaylistMode>(() => {
    const saved = loadSavedState()
    return saved?.playlistMode ?? "loop" // LOOP is default - always cycle through tracks
  })
  const [isInitialized] = useState(true)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const trackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progressIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const switchingRef = useRef(false)

  const tracksRef = useRef(tracks)
  const currentTrackIndexRef = useRef(currentTrackIndex)
  const playlistModeRef = useRef(playlistMode)

  useEffect(() => { tracksRef.current = tracks }, [tracks])
  useEffect(() => { currentTrackIndexRef.current = currentTrackIndex }, [currentTrackIndex])
  useEffect(() => { playlistModeRef.current = playlistMode }, [playlistMode])

  // Initialize audio element
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio()
      audioRef.current.preload = "metadata"
    }
    return () => {
      if (audioRef.current) {
        audioRef.current.pause()
        audioRef.current.src = ""
      }
    }
  }, [])

  // ---- Save position of a specific track ----
  const saveTrackPosition = useCallback((index: number, position: number) => {
    setTracks((prev) =>
      prev.map((t, i) =>
        i === index ? { ...t, seekPosition: position } : t
      )
    )
  }, [])

  // ---- Find next track index with a file ----
  const findNextTrackIndex = useCallback((curIdx: number, mode: PlaylistMode) => {
    const curTracks = tracksRef.current

    // Try tracks after current
    for (let i = curIdx + 1; i < curTracks.length; i++) {
      if (curTracks[i].url) return i
    }

    // In loop mode or sequential with wrap, try from beginning
    if (mode === "loop") {
      for (let i = 0; i <= curIdx; i++) {
        if (curTracks[i].url) return i
      }
    }

    return -1
  }, [])

  // ---- Core play function - ALWAYS resumes from saved seekPosition ----
  const doPlayTrack = useCallback((index: number) => {
    const audio = audioRef.current
    if (!audio) return

    const track = tracksRef.current[index]
    if (!track || !track.url) return

    // Save current track's position before switching away
    const curIdx = currentTrackIndexRef.current
    if (curIdx >= 0 && curIdx !== index && audio.src && !audio.paused) {
      const curPos = audio.currentTime
      setTracks((prev) =>
        prev.map((t, i) =>
          i === curIdx ? { ...t, seekPosition: curPos } : t
        )
      )
    }

    audio.pause()
    audio.src = track.url
    audio.volume = track.volume / 100
    audio.playbackRate = track.speed

    // KEY: Always resume from where the track last stopped
    // If seekPosition is at or past the end, restart from 0
    const resumePosition = (track.seekPosition > 0 && track.seekPosition < track.duration)
      ? track.seekPosition
      : 0
    audio.currentTime = resumePosition

    audio
      .play()
      .then(() => {
        setCurrentTrackIndex(index)
        setIsPlaying(true)
        setCurrentTime(resumePosition)
        // Update seekPosition in case we adjusted it
        setTracks((prev) =>
          prev.map((t, i) =>
            i === index ? { ...t, seekPosition: resumePosition } : t
          )
        )

        if ("mediaSession" in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: track.name || "Audio Track",
            artist: "Audio Player",
            album: "Playlist",
          })
        }
      })
      .catch(() => {
        setCurrentTrackIndex(index)
      })
  }, [])

  // ---- Switch to next track - saves current position, finds next, resumes from its saved position ----
  const switchToNextTrack = useCallback(() => {
    const audio = audioRef.current
    if (!audio || switchingRef.current) return
    switchingRef.current = true

    const curIdx = currentTrackIndexRef.current
    const mode = playlistModeRef.current

    // Save current position before switching
    const currentPosition = audio.currentTime

    if (mode === "single") {
      // In single mode, replay same track from beginning
      audio.currentTime = 0
      audio.play().catch(() => {})
      setTracks((prev) =>
        prev.map((t, i) => (i === curIdx ? { ...t, seekPosition: 0 } : t))
      )
      setCurrentTime(0)
    } else {
      // Save position of current track before leaving it
      setTracks((prev) =>
        prev.map((t, i) =>
          i === curIdx ? { ...t, seekPosition: currentPosition } : t
        )
      )

      // Find next track
      const nextIdx = findNextTrackIndex(curIdx, mode)

      if (nextIdx >= 0) {
        // Play next track - doPlayTrack will resume from its saved seekPosition
        doPlayTrack(nextIdx)
      } else {
        // No more tracks
        audio.pause()
        setIsPlaying(false)
      }
    }

    setTimeout(() => {
      switchingRef.current = false
    }, 500)
  }, [doPlayTrack, findNextTrackIndex])

  // ---- Save state to localStorage ----
  const saveState = useCallback(() => {
    try {
      const state = {
        tracks: tracks.map((t) => ({
          ...t,
          file: null,
          url: "",
        })),
        currentTrackIndex,
        isPlaying,
        playlistMode,
        currentTime: audioRef.current?.currentTime ?? 0,
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // ignore
    }
  }, [tracks, currentTrackIndex, isPlaying, playlistMode])

  // ---- Auto-save on changes ----
  useEffect(() => {
    saveState()
  }, [saveState])

  // ---- Handle track time progress (continuously saves seekPosition) ----
  useEffect(() => {
    if (isPlaying && audioRef.current) {
      progressIntervalRef.current = setInterval(() => {
        if (audioRef.current) {
          const time = audioRef.current.currentTime
          setCurrentTime(time)
          const idx = currentTrackIndexRef.current
          setTracks((prev) =>
            prev.map((t, i) =>
              i === idx ? { ...t, seekPosition: time } : t
            )
          )
        }
      }, 250)
    } else {
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current)
      }
    }
    return () => {
      if (progressIntervalRef.current) {
        clearInterval(progressIntervalRef.current)
      }
    }
  }, [isPlaying, currentTrackIndex])

  // ---- Handle play duration timer ----
  // When a track has played for its playDuration seconds, save position and switch to next
  useEffect(() => {
    if (trackTimerRef.current) {
      clearTimeout(trackTimerRef.current)
      trackTimerRef.current = null
    }

    if (isPlaying && currentTrackIndex >= 0 && !switchingRef.current) {
      const track = tracks[currentTrackIndex]
      if (track && track.playDuration > 0 && track.url) {
        // How much time is left from the current seek position
        const remainingAudio = track.duration - track.seekPosition
        const remainingRealTime = remainingAudio / track.speed
        // The track plays for the shorter of: playDuration or remaining audio time
        const effectiveDuration = Math.min(track.playDuration, remainingRealTime)

        if (effectiveDuration > 0) {
          trackTimerRef.current = setTimeout(() => {
            switchToNextTrack()
          }, effectiveDuration * 1000)
        }
        // If no effective duration left (track is at end), switch immediately
        else if (remainingAudio <= 0) {
          switchToNextTrack()
        }
      }
    }

    return () => {
      if (trackTimerRef.current) {
        clearTimeout(trackTimerRef.current)
      }
    }
  }, [isPlaying, currentTrackIndex, tracks, switchToNextTrack])

  // ---- Handle step interval (auto-advance every N seconds within a track) ----
  useEffect(() => {
    if (stepTimerRef.current) {
      clearTimeout(stepTimerRef.current)
      stepTimerRef.current = null
    }

    if (isPlaying && currentTrackIndex >= 0 && !switchingRef.current) {
      const track = tracks[currentTrackIndex]
      if (track && track.stepInterval > 0 && track.url) {
        stepTimerRef.current = setTimeout(() => {
          const audio = audioRef.current
          if (!audio) return

          const newPosition = audio.currentTime + track.stepInterval
          if (newPosition >= track.duration) {
            // Reached end of track, switch to next
            switchToNextTrack()
          } else {
            // Advance within the track
            audio.currentTime = newPosition
            setCurrentTime(newPosition)
            setTracks((prev) =>
              prev.map((t, i) =>
                i === currentTrackIndex ? { ...t, seekPosition: newPosition } : t
              )
            )
          }
        }, track.stepInterval * 1000)
      }
    }

    return () => {
      if (stepTimerRef.current) {
        clearTimeout(stepTimerRef.current)
      }
    }
  }, [isPlaying, currentTrackIndex, tracks, switchToNextTrack])

  // ---- Handle audio natural end ----
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const handleEnded = () => {
      // When a track naturally ends, save its position as the end
      // so when we loop back, we restart from 0
      const idx = currentTrackIndexRef.current
      if (idx >= 0) {
        setTracks((prev) =>
          prev.map((t, i) =>
            i === idx ? { ...t, seekPosition: 0 } : t // Reset to 0 since track ended
          )
        )
      }
      switchToNextTrack()
    }
    audio.addEventListener("ended", handleEnded)
    return () => audio.removeEventListener("ended", handleEnded)
  }, [switchToNextTrack])

  // ---- Setup media session ----
  useEffect(() => {
    if (!("mediaSession" in navigator)) return

    navigator.mediaSession.setActionHandler("play", () => {
      const audio = audioRef.current
      if (audio) {
        audio.play().then(() => setIsPlaying(true)).catch(() => {})
      }
    })
    navigator.mediaSession.setActionHandler("pause", () => {
      const audio = audioRef.current
      if (audio) {
        audio.pause()
        setIsPlaying(false)
        const idx = currentTrackIndexRef.current
        if (idx >= 0) {
          setTracks((prev) =>
            prev.map((t, i) =>
              i === idx ? { ...t, seekPosition: audio.currentTime } : t
            )
          )
        }
      }
    })
    navigator.mediaSession.setActionHandler("previoustrack", () => {
      const curIdx = currentTrackIndexRef.current
      // Find previous track
      const curTracks = tracksRef.current
      for (let i = curIdx - 1; i >= 0; i--) {
        if (curTracks[i].url) {
          doPlayTrack(i)
          return
        }
      }
      // Wrap to last track in loop mode
      if (playlistModeRef.current === "loop") {
        for (let i = curTracks.length - 1; i >= 0; i--) {
          if (curTracks[i].url) {
            doPlayTrack(i)
            return
          }
        }
      }
    })
    navigator.mediaSession.setActionHandler("nexttrack", () => {
      const nextIdx = findNextTrackIndex(
        currentTrackIndexRef.current,
        playlistModeRef.current
      )
      if (nextIdx >= 0) {
        doPlayTrack(nextIdx)
      }
    })
  }, [doPlayTrack, findNextTrackIndex])

  // ---- Public API ----
  const playTrack = useCallback(
    (index: number) => {
      doPlayTrack(index)
    },
    [doPlayTrack]
  )

  const pauseTrack = useCallback(() => {
    const audio = audioRef.current
    if (!audio) return

    audio.pause()
    setIsPlaying(false)

    // Save position on pause
    const idx = currentTrackIndexRef.current
    if (idx >= 0) {
      saveTrackPosition(idx, audio.currentTime)
    }
  }, [saveTrackPosition])

  const resumeTrack = useCallback(() => {
    const audio = audioRef.current
    if (!audio || currentTrackIndexRef.current < 0) return

    audio.play().then(() => {
      setIsPlaying(true)
    })
  }, [])

  const seekTo = useCallback((time: number) => {
    const audio = audioRef.current
    if (!audio) return

    audio.currentTime = time
    setCurrentTime(time)

    const idx = currentTrackIndexRef.current
    if (idx >= 0) {
      saveTrackPosition(idx, time)
    }
  }, [saveTrackPosition])

  const updateTrack = useCallback((index: number, updates: Partial<AudioTrack>) => {
    setTracks((prev) => {
      const newTracks = [...prev]
      newTracks[index] = { ...newTracks[index], ...updates }

      if (index === currentTrackIndexRef.current && audioRef.current) {
        if (updates.volume !== undefined) {
          audioRef.current.volume = updates.volume / 100
        }
        if (updates.speed !== undefined) {
          audioRef.current.playbackRate = updates.speed
        }
        if (updates.seekPosition !== undefined) {
          audioRef.current.currentTime = updates.seekPosition
          setCurrentTime(updates.seekPosition)
        }
      }

      return newTracks
    })
  }, [])

  const loadFile = useCallback((index: number, file: File) => {
    const oldTrack = tracksRef.current[index]
    if (oldTrack.url) {
      URL.revokeObjectURL(oldTrack.url)
    }

    const url = URL.createObjectURL(file)
    const audio = new Audio()
    audio.src = url

    audio.addEventListener("loadedmetadata", () => {
      const duration = audio.duration
      setTracks((prev) => {
        const newTracks = [...prev]
        newTracks[index] = {
          ...newTracks[index],
          name: file.name.replace(/\.[^/.]+$/, ""),
          file,
          url,
          duration,
          seekPosition: 0,
          playDuration: Math.min(newTracks[index].playDuration, duration),
        }
        return newTracks
      })
    })

    audio.addEventListener("error", () => {
      setTracks((prev) => {
        const newTracks = [...prev]
        newTracks[index] = {
          ...newTracks[index],
          name: file.name.replace(/\.[^/.]+$/, ""),
          file,
          url,
          duration: 0,
          seekPosition: 0,
        }
        return newTracks
      })
    })
  }, [])

  const removeFile = useCallback((index: number) => {
    const track = tracksRef.current[index]
    if (track.url) {
      URL.revokeObjectURL(track.url)
    }

    if (index === currentTrackIndexRef.current) {
      audioRef.current?.pause()
      setIsPlaying(false)
      setCurrentTrackIndex(-1)
      setCurrentTime(0)
    }

    setTracks((prev) => {
      const newTracks = [...prev]
      newTracks[index] = createEmptyTrack(index)
      return newTracks
    })
  }, [])

  const stopAll = useCallback(() => {
    const audio = audioRef.current
    if (audio) {
      const idx = currentTrackIndexRef.current
      if (idx >= 0) {
        saveTrackPosition(idx, audio.currentTime)
      }
      audio.pause()
      audio.src = ""
    }
    setIsPlaying(false)
    setCurrentTrackIndex(-1)
    setCurrentTime(0)
    if (trackTimerRef.current) clearTimeout(trackTimerRef.current)
    if (stepTimerRef.current) clearTimeout(stepTimerRef.current)
  }, [saveTrackPosition])

  return {
    tracks,
    currentTrackIndex,
    isPlaying,
    currentTime,
    playlistMode,
    isInitialized,
    playTrack,
    pauseTrack,
    resumeTrack,
    seekTo,
    updateTrack,
    loadFile,
    removeFile,
    setPlaylistMode,
    stopAll,
  }
}
