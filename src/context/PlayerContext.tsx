import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { Song, PlaybackMode, RepeatOption } from '../types';
import { storage } from '../services/storage';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface PlayerContextType {
  currentSong: Song | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  playbackMode: PlaybackMode;
  repeatCount: RepeatOption;
  currentRepeatIteration: number;
  queue: Song[];
  queueIndex: number;
  showFullPlayer: boolean;
  showQueueModal: boolean;
  isVideoVisible: boolean;
  error: string | null;

  // Actions
  playSong: (song: Song, contextQueue?: Song[], startIndex?: number) => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  nextSong: () => void;
  prevSong: () => void;
  setPlaybackMode: (mode: PlaybackMode) => void;
  cyclePlaybackMode: () => void;
  setRepeatCount: (count: RepeatOption) => void;
  addToQueue: (song: Song, playNext?: boolean) => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  setShowFullPlayer: (show: boolean) => void;
  setShowQueueModal: (show: boolean) => void;
  setIsVideoVisible: (visible: boolean) => void;
}

const PlayerContext = createContext<PlayerContextType | null>(null);

const DEFAULT_PREFS = storage.getPlayerPrefs();

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [volume, setVolumeState] = useState<number>(DEFAULT_PREFS.volume ?? 80);
  const [isMuted, setIsMuted] = useState<boolean>(DEFAULT_PREFS.isMuted ?? false);

  const [playbackMode, setPlaybackModeState] = useState<PlaybackMode>(DEFAULT_PREFS.playbackMode ?? 'normal');
  const [repeatCount, setRepeatCountState] = useState<RepeatOption>(DEFAULT_PREFS.repeatCount ?? 'off');
  const [currentRepeatIteration, setCurrentRepeatIteration] = useState<number>(1);

  const [queue, setQueue] = useState<Song[]>([]);
  const [queueIndex, setQueueIndex] = useState<number>(0);
  const [showFullPlayer, setShowFullPlayer] = useState<boolean>(false);
  const [showQueueModal, setShowQueueModal] = useState<boolean>(false);
  const [isVideoVisible, setIsVideoVisible] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Dual Engine Refs: HTML5 <audio> (for 16D/8D MP3 audioUrl) + YouTube IFrame fallback
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeEngineRef = useRef<'audio' | 'youtube'>('youtube');

  const playerRef = useRef<any>(null);
  const playerReadyRef = useRef<boolean>(false);
  const ytScriptLoadedRef = useRef<boolean>(false);

  const currentSongRef = useRef<Song | null>(null);
  const queueRef = useRef<Song[]>([]);
  const queueIndexRef = useRef<number>(0);
  const playbackModeRef = useRef<PlaybackMode>(playbackMode);
  const repeatCountRef = useRef<RepeatOption>(repeatCount);
  const currentRepeatIterationRef = useRef<number>(1);
  const isPlayingRef = useRef<boolean>(false);
  const isSkippingRef = useRef<boolean>(false);
  const intendedPlayingRef = useRef<boolean>(false);
  const currentTimeRef = useRef<number>(0);
  const durationRef = useRef<number>(0);
  const volumeRef = useRef<number>(volume);
  const isMutedRef = useRef<boolean>(isMuted);

  // Keep refs in sync
  currentSongRef.current = currentSong;
  queueRef.current = queue;
  queueIndexRef.current = queueIndex;
  playbackModeRef.current = playbackMode;
  repeatCountRef.current = repeatCount;
  currentRepeatIterationRef.current = currentRepeatIteration;
  isPlayingRef.current = isPlaying;
  currentTimeRef.current = currentTime;
  durationRef.current = duration;
  volumeRef.current = volume;
  isMutedRef.current = isMuted;

  // Persist prefs whenever changed
  useEffect(() => {
    storage.savePlayerPrefs({
      volume,
      isMuted,
      playbackMode,
      repeatCount,
    });
  }, [volume, isMuted, playbackMode, repeatCount]);

  // Helper: Stop YouTube safely
  const pauseYouTube = useCallback(() => {
    if (playerRef.current && playerReadyRef.current) {
      try {
        playerRef.current.pauseVideo();
      } catch {}
    }
  }, []);

  // Helper: Stop HTML5 Audio safely
  const pauseHtmlAudio = useCallback(() => {
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {}
    }
  }, []);

  // Load & play a track on whichever engine it needs (audioUrl -> HTML5 Audio, else YouTube)
  const startTrackPlayback = useCallback((track: Song) => {
    const useHtmlAudio = Boolean(track.audioUrl && track.audioUrl.trim().length > 0);

    if (useHtmlAudio && audioRef.current) {
      activeEngineRef.current = 'audio';
      pauseYouTube();
      const audio = audioRef.current;
      audio.src = track.audioUrl!;
      audio.volume = isMutedRef.current ? 0 : Math.max(0, Math.min(1, volumeRef.current / 100));
      audio.muted = isMutedRef.current;
      audio.currentTime = 0;
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        playPromise.catch((err) => {
          console.warn('HTML5 Audio autoplay blocked or failed:', err);
          setIsLoading(false);
          setIsPlaying(false);
        });
      }
    } else {
      activeEngineRef.current = 'youtube';
      pauseHtmlAudio();
      if (playerRef.current && playerReadyRef.current) {
        try {
          playerRef.current.loadVideoById({
            videoId: track.youtubeId,
            suggestedQuality: 'default',
          });
          playerRef.current.playVideo();
        } catch (e) {
          console.error('Error loading YouTube video', e);
        }
      }
    }
  }, [pauseYouTube, pauseHtmlAudio]);

  // Restart current track helper
  const restartCurrentSong = useCallback(() => {
    setCurrentTime(0);
    currentTimeRef.current = 0;
    intendedPlayingRef.current = true;

    if (activeEngineRef.current === 'audio' && audioRef.current) {
      try {
        audioRef.current.currentTime = 0;
        audioRef.current.play().catch(() => {});
        setIsPlaying(true);
        setIsLoading(false);
      } catch (e) {
        console.error('Error restarting HTML5 audio', e);
      }
    } else if (playerRef.current && playerReadyRef.current) {
      try {
        playerRef.current.seekTo(0, true);
        playerRef.current.playVideo();
        setIsPlaying(true);
        setIsLoading(false);
      } catch (e) {
        console.error('Error restarting YouTube song', e);
      }
    }
  }, []);

  // Internal function to load and play a track by index in queue
  const playTrackAtIndex = useCallback((idx: number) => {
    const q = queueRef.current;
    if (!q || q.length === 0 || idx < 0 || idx >= q.length) {
      setIsPlaying(false);
      setIsLoading(false);
      intendedPlayingRef.current = false;
      return;
    }

    const nextTrack = q[idx];
    setQueueIndex(idx);
    queueIndexRef.current = idx;
    setCurrentSong(nextTrack);
    currentSongRef.current = nextTrack;
    setCurrentTime(0);
    currentTimeRef.current = 0;
    setDuration(nextTrack.duration || 0);
    durationRef.current = nextTrack.duration || 0;
    setIsLoading(true);
    setError(null);

    setCurrentRepeatIteration(1);
    currentRepeatIterationRef.current = 1;
    intendedPlayingRef.current = true;

    startTrackPlayback(nextTrack);
  }, [startTrackPlayback]);

  // Next song handler
  const nextSong = useCallback(() => {
    const q = queueRef.current;
    if (!q || q.length === 0) return;

    setCurrentRepeatIteration(1);
    currentRepeatIterationRef.current = 1;

    let nextIdx = queueIndexRef.current + 1;
    if (nextIdx >= q.length) {
      if (playbackModeRef.current === 'repeat-playlist') {
        nextIdx = 0;
      } else {
        setIsPlaying(false);
        intendedPlayingRef.current = false;
        return;
      }
    }

    playTrackAtIndex(nextIdx);
  }, [playTrackAtIndex]);

  // Handle Track Ended (called by BOTH HTML5 Audio 'ended' and YouTube state === 0)
  const handleTrackEnded = useCallback(() => {
    if (isSkippingRef.current) return;

    const mode = playbackModeRef.current;
    const targetRepeat = repeatCountRef.current;

    if (mode === 'repeat-song' || targetRepeat === 'inf') {
      restartCurrentSong();
      return;
    }

    if (mode === 'repeat-count' && targetRepeat !== 'off') {
      const maxCount = parseInt(targetRepeat, 10);
      const currentIter = currentRepeatIterationRef.current;

      if (!isNaN(maxCount) && currentIter < maxCount) {
        const nextIter = currentIter + 1;
        setCurrentRepeatIteration(nextIter);
        currentRepeatIterationRef.current = nextIter;
        restartCurrentSong();
        return;
      } else {
        setCurrentRepeatIteration(1);
        currentRepeatIterationRef.current = 1;
      }
    }

    const q = queueRef.current;
    if (!q || q.length === 0) {
      setIsPlaying(false);
      intendedPlayingRef.current = false;
      return;
    }

    let nextIdx = queueIndexRef.current + 1;

    if (nextIdx >= q.length) {
      if (mode === 'repeat-playlist') {
        nextIdx = 0;
      } else if (mode === 'shuffle') {
        const current = currentSongRef.current;
        const others = q.filter((s) => s.id !== current?.id);
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j], others[i]];
        }
        const newShuffled = current ? [current, ...others] : others;
        setQueue(newShuffled);
        queueRef.current = newShuffled;
        nextIdx = newShuffled.length > 1 ? 1 : 0;
      } else {
        setIsPlaying(false);
        intendedPlayingRef.current = false;
        return;
      }
    }

    playTrackAtIndex(nextIdx);
  }, [restartCurrentSong, playTrackAtIndex]);

  const handleTrackEndedRef = useRef(handleTrackEnded);
  handleTrackEndedRef.current = handleTrackEnded;

  const nextSongRef = useRef(nextSong);
  nextSongRef.current = nextSong;

  // Seek handler
  const seekTo = useCallback((seconds: number) => {
    const safeSec = Math.max(0, seconds);
    setCurrentTime(safeSec);
    currentTimeRef.current = safeSec;

    if (activeEngineRef.current === 'audio' && audioRef.current) {
      try {
        audioRef.current.currentTime = safeSec;
      } catch (e) {
        console.error('HTML5 Audio seek error', e);
      }
    } else if (playerRef.current && playerReadyRef.current) {
      try {
        playerRef.current.seekTo(safeSec, true);
      } catch (e) {
        console.error('YouTube seek error', e);
      }
    }
  }, []);

  // Previous song handler (uses currentTimeRef to avoid recreating every 400ms!)
  const prevSong = useCallback(() => {
    if (currentTimeRef.current > 3) {
      seekTo(0);
      return;
    }

    const q = queueRef.current;
    if (!q || q.length === 0) return;

    setCurrentRepeatIteration(1);
    currentRepeatIterationRef.current = 1;

    let prevIdx = queueIndexRef.current - 1;
    if (prevIdx < 0) {
      prevIdx = playbackModeRef.current === 'repeat-playlist' ? q.length - 1 : 0;
    }

    playTrackAtIndex(prevIdx);
  }, [seekTo, playTrackAtIndex]);

  const prevSongRef = useRef(prevSong);
  prevSongRef.current = prevSong;

  // Initialize persistent HTML5 <audio> element once for native background playback
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.crossOrigin = 'anonymous';
    audioRef.current = audio;

    const onPlay = () => {
      if (activeEngineRef.current !== 'audio') return;
      setIsPlaying(true);
      setIsLoading(false);
      setError(null);
      intendedPlayingRef.current = true;
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'playing'; } catch {}
      }
    };

    const onPause = () => {
      if (activeEngineRef.current !== 'audio') return;
      setIsPlaying(false);
      setIsLoading(false);
      // Do NOT clear intendedPlayingRef if document is hidden (OS background interruption)
      if (!document.hidden) {
        intendedPlayingRef.current = false;
      }
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'paused'; } catch {}
      }
    };

    const onWaiting = () => {
      if (activeEngineRef.current !== 'audio') return;
      setIsLoading(true);
    };

    const onCanPlay = () => {
      if (activeEngineRef.current !== 'audio') return;
      setIsLoading(false);
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration)) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
      }
    };

    const onTimeUpdate = () => {
      if (activeEngineRef.current !== 'audio') return;
      setCurrentTime(audio.currentTime || 0);
      currentTimeRef.current = audio.currentTime || 0;
      if (audio.duration && !isNaN(audio.duration) && isFinite(audio.duration) && audio.duration !== durationRef.current) {
        setDuration(audio.duration);
        durationRef.current = audio.duration;
      }
    };

    const onEnded = () => {
      if (activeEngineRef.current !== 'audio') return;
      setTimeout(() => {
        handleTrackEndedRef.current();
      }, 60);
    };

    const onError = () => {
      if (activeEngineRef.current !== 'audio') return;
      setIsLoading(false);
      const track = currentSongRef.current;
      // Fallback to YouTube if MP3 fails to load
      if (track && track.youtubeId) {
        console.warn('HTML5 Audio failed, falling back to YouTube for:', track.title);
        activeEngineRef.current = 'youtube';
        if (playerRef.current && playerReadyRef.current) {
          try {
            playerRef.current.loadVideoById({ videoId: track.youtubeId, suggestedQuality: 'default' });
            playerRef.current.playVideo();
            return;
          } catch {}
        }
      }
      setError('Audio file could not be played.');
    };

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('loadedmetadata', onCanPlay);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.src = '';
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('loadedmetadata', onCanPlay);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  // Initialize YouTube IFrame Player once (no stale deps!)
  const initPlayer = useCallback(() => {
    if (playerRef.current) return;

    try {
      playerRef.current = new window.YT.Player('vibebox-yt-iframe-host', {
        height: '100%',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          modestbranding: 1,
          fs: 1,
          iv_load_policy: 3,
        },
        events: {
          onReady: (event: any) => {
            playerReadyRef.current = true;
            event.target.setVolume(volumeRef.current);
            if (isMutedRef.current) event.target.mute();

            if (currentSongRef.current && activeEngineRef.current === 'youtube') {
              event.target.loadVideoById({
                videoId: currentSongRef.current.youtubeId,
                suggestedQuality: 'default',
              });
            }
          },
          onStateChange: (event: any) => {
            if (activeEngineRef.current !== 'youtube') return;
            const state = event.data;
            if (state === 1) {
              setIsPlaying(true);
              setIsLoading(false);
              setError(null);
              intendedPlayingRef.current = true;
              if ('mediaSession' in navigator) {
                try { navigator.mediaSession.playbackState = 'playing'; } catch {}
              }
              if (playerRef.current?.getDuration) {
                const dur = playerRef.current.getDuration() || 0;
                if (dur > 0) {
                  setDuration(dur);
                  durationRef.current = dur;
                }
              }
            } else if (state === 2) {
              setIsPlaying(false);
              setIsLoading(false);
              // CRITICAL FIX: Don't wipe intendedPlayingRef if browser paused YouTube in background
              if (!document.hidden) {
                intendedPlayingRef.current = false;
              }
              if ('mediaSession' in navigator) {
                try { navigator.mediaSession.playbackState = 'paused'; } catch {}
              }
            } else if (state === 3) {
              setIsLoading(true);
            } else if (state === 0) {
              setTimeout(() => {
                handleTrackEndedRef.current();
              }, 60);
            }
          },
          onError: (event: any) => {
            if (activeEngineRef.current !== 'youtube') return;
            setIsLoading(false);
            const errCode = event.data;
            let errMsg = 'Playback error occurred.';
            if (errCode === 101 || errCode === 150) {
              errMsg = 'This video cannot be played in embedded mode by request of owner.';
            } else if (errCode === 100) {
              errMsg = 'Video was deleted or marked private.';
            } else if (errCode === 2) {
              errMsg = 'Invalid YouTube video ID parameter.';
            }
            setError(errMsg);

            isSkippingRef.current = true;
            setTimeout(() => {
              isSkippingRef.current = false;
              if (queueRef.current.length > 1) {
                nextSongRef.current();
              }
            }, 2000);
          },
        },
      });
    } catch (e) {
      console.warn('Could not initialize YouTube Player yet:', e);
    }
  }, []);

  // Load YouTube script strictly once
  useEffect(() => {
    if (window.YT && window.YT.Player) {
      initPlayer();
      return;
    }
    if (ytScriptLoadedRef.current) return;
    ytScriptLoadedRef.current = true;

    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    const firstScriptTag = document.getElementsByTagName('script')[0];
    firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);

    window.onYouTubeIframeAPIReady = () => {
      initPlayer();
    };
  }, [initPlayer]);

  // Polling current playback time & duration for YouTube engine only
  useEffect(() => {
    const interval = setInterval(() => {
      if (
        activeEngineRef.current === 'youtube' &&
        playerRef.current &&
        playerReadyRef.current &&
        isPlayingRef.current
      ) {
        try {
          const time = playerRef.current.getCurrentTime() || 0;
          const dur = playerRef.current.getDuration() || 0;
          setCurrentTime(time);
          currentTimeRef.current = time;
          if (dur > 0 && dur !== durationRef.current) {
            setDuration(dur);
            durationRef.current = dur;
          }
        } catch {}
      }
    }, 400);

    return () => clearInterval(interval);
  }, []);

  // Play a specific song with optional context queue
  const playSong = useCallback(
    (song: Song, contextQueue?: Song[], startIndex?: number) => {
      let newQueue = contextQueue ? [...contextQueue] : [song];
      let newIndex = 0;

      if (contextQueue && startIndex !== undefined) {
        newIndex = startIndex;
      } else if (contextQueue) {
        const idx = contextQueue.findIndex((s) => s.id === song.id);
        newIndex = idx !== -1 ? idx : 0;
      }

      if (playbackModeRef.current === 'shuffle' && contextQueue && contextQueue.length > 1) {
        const remaining = contextQueue.filter((s) => s.id !== song.id);
        for (let i = remaining.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
        }
        newQueue = [song, ...remaining];
        newIndex = 0;
      }

      setQueue(newQueue);
      queueRef.current = newQueue;
      setQueueIndex(newIndex);
      queueIndexRef.current = newIndex;
      setCurrentSong(song);
      currentSongRef.current = song;
      setIsLoading(true);
      setError(null);
      setCurrentTime(0);
      currentTimeRef.current = 0;
      setDuration(song.duration || 0);
      durationRef.current = song.duration || 0;

      setCurrentRepeatIteration(1);
      currentRepeatIterationRef.current = 1;
      intendedPlayingRef.current = true;

      startTrackPlayback(song);
    },
    [startTrackPlayback]
  );

  const togglePlay = useCallback(() => {
    if (!currentSongRef.current) {
      if (queueRef.current.length > 0) {
        playSong(queueRef.current[0], queueRef.current, 0);
      }
      return;
    }

    if (activeEngineRef.current === 'audio' && audioRef.current) {
      try {
        if (isPlayingRef.current) {
          intendedPlayingRef.current = false;
          audioRef.current.pause();
          setIsPlaying(false);
        } else {
          intendedPlayingRef.current = true;
          audioRef.current.play().catch(() => {});
          setIsPlaying(true);
        }
      } catch (e) {
        console.error('HTML5 Audio toggle error', e);
      }
      return;
    }

    if (!playerRef.current || !playerReadyRef.current) return;

    try {
      if (isPlayingRef.current) {
        intendedPlayingRef.current = false;
        playerRef.current.pauseVideo();
        setIsPlaying(false);
        if ('mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'paused'; } catch {}
        }
      } else {
        intendedPlayingRef.current = true;
        playerRef.current.playVideo();
        setIsPlaying(true);
        if ('mediaSession' in navigator) {
          try { navigator.mediaSession.playbackState = 'playing'; } catch {}
        }
      }
    } catch (e) {
      console.error('Error toggling play state', e);
    }
  }, [playSong]);

  const setVolume = useCallback((newVol: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(newVol)));
    setVolumeState(clamped);
    volumeRef.current = clamped;
    if (clamped > 0 && isMutedRef.current) {
      setIsMuted(false);
      isMutedRef.current = false;
    }

    if (audioRef.current) {
      audioRef.current.volume = clamped / 100;
      audioRef.current.muted = clamped === 0;
    }

    if (playerRef.current && playerReadyRef.current) {
      try {
        playerRef.current.setVolume(clamped);
        if (clamped === 0) {
          playerRef.current.mute();
        } else {
          playerRef.current.unMute();
        }
      } catch (e) {
        console.error('Set volume error', e);
      }
    }
  }, []);

  const toggleMute = useCallback(() => {
    const nextMute = !isMutedRef.current;
    setIsMuted(nextMute);
    isMutedRef.current = nextMute;

    if (audioRef.current) {
      audioRef.current.muted = nextMute;
      if (!nextMute) {
        audioRef.current.volume = (volumeRef.current || 50) / 100;
      }
    }

    if (playerRef.current && playerReadyRef.current) {
      try {
        if (nextMute) {
          playerRef.current.mute();
        } else {
          playerRef.current.unMute();
          playerRef.current.setVolume(volumeRef.current || 50);
        }
      } catch (e) {
        console.error('Toggle mute error', e);
      }
    }
  }, []);

  const setPlaybackMode = useCallback((mode: PlaybackMode) => {
    setPlaybackModeState(mode);
    playbackModeRef.current = mode;

    if (mode === 'repeat-song') {
      setRepeatCountState('inf');
      repeatCountRef.current = 'inf';
    } else if (mode === 'normal' || mode === 'repeat-playlist') {
      setRepeatCountState('off');
      repeatCountRef.current = 'off';
    }
  }, []);

  const cyclePlaybackMode = useCallback(() => {
    setPlaybackModeState((prev) => {
      let next: PlaybackMode = 'normal';
      if (prev === 'normal') next = 'repeat-playlist';
      else if (prev === 'repeat-playlist') next = 'repeat-song';
      else if (prev === 'repeat-song') next = 'shuffle';
      else if (prev === 'shuffle') next = 'normal';
      else next = 'normal';

      playbackModeRef.current = next;
      if (next === 'repeat-song') {
        setRepeatCountState('inf');
        repeatCountRef.current = 'inf';
      } else {
        setRepeatCountState('off');
        repeatCountRef.current = 'off';
      }
      return next;
    });
  }, []);

  const setRepeatCount = useCallback((option: RepeatOption) => {
    setRepeatCountState(option);
    repeatCountRef.current = option;
    setCurrentRepeatIteration(1);
    currentRepeatIterationRef.current = 1;

    if (option === 'off') {
      if (playbackModeRef.current === 'repeat-count' || playbackModeRef.current === 'repeat-song') {
        setPlaybackModeState('normal');
        playbackModeRef.current = 'normal';
      }
    } else if (option === 'inf') {
      setPlaybackModeState('repeat-song');
      playbackModeRef.current = 'repeat-song';
    } else {
      setPlaybackModeState('repeat-count');
      playbackModeRef.current = 'repeat-count';
    }
  }, []);

  const addToQueue = useCallback((song: Song, playNext: boolean = false) => {
    setQueue((prev) => {
      if (prev.length === 0) return [song];
      if (playNext) {
        const insertIdx = queueIndexRef.current + 1;
        const copy = [...prev];
        copy.splice(insertIdx, 0, song);
        return copy;
      }
      return [...prev, song];
    });
  }, []);

  const removeFromQueue = useCallback((index: number) => {
    setQueue((prev) => {
      const nextQ = prev.filter((_, i) => i !== index);
      if (index < queueIndexRef.current) {
        setQueueIndex((idx) => Math.max(0, idx - 1));
      }
      return nextQ;
    });
  }, []);

  const clearQueue = useCallback(() => {
    if (currentSongRef.current) {
      setQueue([currentSongRef.current]);
      setQueueIndex(0);
    } else {
      setQueue([]);
      setQueueIndex(0);
    }
  }, []);

  const reorderQueue = useCallback((fromIndex: number, toIndex: number) => {
    setQueue((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);

      if (queueIndexRef.current === fromIndex) {
        setQueueIndex(toIndex);
      } else if (fromIndex < queueIndexRef.current && toIndex >= queueIndexRef.current) {
        setQueueIndex((idx) => idx - 1);
      } else if (fromIndex > queueIndexRef.current && toIndex <= queueIndexRef.current) {
        setQueueIndex((idx) => idx + 1);
      }
      return copy;
    });
  }, []);

  // Global Keyboard Shortcuts (stable listener using refs)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        nextSongRef.current();
      } else if (e.code === 'ArrowLeft' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        prevSongRef.current();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekTo(Math.min(durationRef.current, currentTimeRef.current + 5));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekTo(Math.max(0, currentTimeRef.current - 5));
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, seekTo, toggleMute]);

  // MediaSession Metadata sync
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    if (currentSong) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: currentSong.title,
          artist: currentSong.channel || 'VIBEBOX Artist',
          album: currentSong.audioUrl ? 'VIBEBOX 16D Spatial' : 'VIBEBOX Music',
          artwork: currentSong.thumbnailUrl
            ? [
                { src: currentSong.thumbnailUrl, sizes: '96x96', type: 'image/jpeg' },
                { src: currentSong.thumbnailUrl, sizes: '128x128', type: 'image/jpeg' },
                { src: currentSong.thumbnailUrl, sizes: '256x256', type: 'image/jpeg' },
                { src: currentSong.thumbnailUrl, sizes: '512x512', type: 'image/jpeg' },
              ]
            : [],
        });
      } catch (e) {
        console.warn('MediaSession metadata error', e);
      }
    } else {
      navigator.mediaSession.metadata = null;
    }

    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {}
  }, [currentSong, isPlaying]);

  // MediaSession Action Handlers (REGISTERED ONCE — fixes Android lock-screen drop bug!)
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;

    const setHandler = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {}
    };

    setHandler('play', () => {
      intendedPlayingRef.current = true;
      if (activeEngineRef.current === 'audio' && audioRef.current) {
        audioRef.current.play().catch(() => {});
      } else if (playerRef.current && playerReadyRef.current) {
        try { playerRef.current.playVideo(); } catch {}
      }
      setIsPlaying(true);
      try { navigator.mediaSession.playbackState = 'playing'; } catch {}
    });

    setHandler('pause', () => {
      intendedPlayingRef.current = false;
      if (activeEngineRef.current === 'audio' && audioRef.current) {
        audioRef.current.pause();
      } else if (playerRef.current && playerReadyRef.current) {
        try { playerRef.current.pauseVideo(); } catch {}
      }
      setIsPlaying(false);
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    });

    setHandler('previoustrack', () => prevSongRef.current());
    setHandler('nexttrack', () => nextSongRef.current());

    setHandler('seekto', (details) => {
      if (details.seekTime !== undefined && details.seekTime !== null) {
        seekTo(details.seekTime);
      }
    });

    setHandler('seekbackward', (details) => {
      seekTo(Math.max(0, currentTimeRef.current - (details.seekOffset || 10)));
    });

    setHandler('seekforward', (details) => {
      seekTo(Math.min(durationRef.current, currentTimeRef.current + (details.seekOffset || 10)));
    });

    setHandler('stop', () => {
      intendedPlayingRef.current = false;
      if (activeEngineRef.current === 'audio' && audioRef.current) {
        audioRef.current.pause();
      } else if (playerRef.current && playerReadyRef.current) {
        try { playerRef.current.pauseVideo(); } catch {}
      }
      setIsPlaying(false);
      try { navigator.mediaSession.playbackState = 'paused'; } catch {}
    });

    return () => {
      const actions: MediaSessionAction[] = [
        'play', 'pause', 'previoustrack', 'nexttrack',
        'seekto', 'seekbackward', 'seekforward', 'stop',
      ];
      actions.forEach((a) => setHandler(a, null));
    };
  }, [seekTo]);

  // MediaSession Position State sync
  useEffect(() => {
    if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
    if (duration > 0 && currentTime >= 0 && isFinite(duration) && isFinite(currentTime)) {
      try {
        navigator.mediaSession.setPositionState({
          duration: Math.max(0, duration),
          playbackRate: 1,
          position: Math.min(duration, Math.max(0, currentTime)),
        });
      } catch {}
    }
  }, [currentTime, duration]);

  // Tab Visibility & Focus Auto-Resume Listener
  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      if (!document.hidden && intendedPlayingRef.current) {
        if (activeEngineRef.current === 'audio' && audioRef.current) {
          if (audioRef.current.paused) {
            audioRef.current.play().catch(() => {});
            setIsPlaying(true);
          }
        } else if (playerRef.current && playerReadyRef.current) {
          try {
            const playerState = playerRef.current.getPlayerState ? playerRef.current.getPlayerState() : -1;
            if (playerState !== 1 && playerState !== 3) {
              playerRef.current.playVideo();
              setIsPlaying(true);
              if ('mediaSession' in navigator) {
                navigator.mediaSession.playbackState = 'playing';
              }
            }
          } catch (e) {
            console.warn('Visibility resume error:', e);
          }
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, []);

  return (
    <PlayerContext.Provider
      value={{
        currentSong,
        isPlaying,
        isLoading,
        currentTime,
        duration,
        volume,
        isMuted,
        playbackMode,
        repeatCount,
        currentRepeatIteration,
        queue,
        queueIndex,
        showFullPlayer,
        showQueueModal,
        isVideoVisible,
        error,
        playSong,
        togglePlay,
        seekTo,
        setVolume,
        toggleMute,
        nextSong,
        prevSong,
        setPlaybackMode,
        cyclePlaybackMode,
        setRepeatCount,
        addToQueue,
        removeFromQueue,
        clearQueue,
        reorderQueue,
        setShowFullPlayer,
        setShowQueueModal,
        setIsVideoVisible,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
};

export const usePlayer = () => {
  const context = useContext(PlayerContext);
  if (!context) {
    throw new Error('usePlayer must be used within a PlayerProvider');
  }
  return context;
};
