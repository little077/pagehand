import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

const BOTTOM_THRESHOLD = 32;
const DETACH_THRESHOLD = 80;
const BUTTON_MIN_DISTANCE = 96;
const INSTANT_LOCK_MS = 80;
const SMOOTH_LOCK_MS = 300;
const CONTENT_REPLACEMENT_GUARD_MS = 80;
const USER_SCROLL_INTENT_MS = 300;

const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Spacebar',
]);

type Connection = 'connecting' | 'ready' | 'lost';
type ProgramScroll = 'instant' | 'smooth';

interface UseStickToBottomOptions {
  viewportRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  connection: Connection;
  sessionId: string | null;
  busy: boolean;
  /** 空状态首页不需要跟随到底部；发第一条消息后应传 true。 */
  follow?: boolean;
}

interface StickToBottom {
  showButton: boolean;
  forceFollow: () => void;
  scrollToBottom: () => void;
}

function distanceToBottom(viewport: HTMLElement): number {
  return Math.max(0, viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight);
}

function useStickToBottom({
  viewportRef,
  contentRef,
  connection,
  sessionId,
  busy,
  follow = true,
}: UseStickToBottomOptions): StickToBottom {
  const [showButton, setShowButton] = useState(false);
  const followRef = useRef(follow);
  followRef.current = follow;
  const stickyRef = useRef(false);
  const initializedRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const previousConnectionRef = useRef<Connection>('connecting');
  const connectionReadyRef = useRef(false);
  const busyRef = useRef(busy);
  connectionReadyRef.current = connection === 'ready';
  busyRef.current = busy;

  const viewportElementRef = useRef<HTMLElement | null>(null);
  const contentElementRef = useRef<HTMLElement | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const runtimeCleanupRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const frameBehaviorRef = useRef<ProgramScroll>('instant');
  const frameForceRef = useRef(false);
  const requestFrameRef = useRef<(behavior?: ProgramScroll) => void>(() => {});
  const unlockTimerRef = useRef<number | null>(null);
  const suppressionTimerRef = useRef<number | null>(null);
  const userScrollTimerRef = useRef<number | null>(null);
  const lockedRef = useRef(false);
  const smoothRef = useRef(false);
  const suppressScrollRef = useRef(false);
  const userScrollIntentRef = useRef(false);
  const userScrollAtBottomRef = useRef(false);
  const pointerScrollRef = useRef(false);
  const pendingFollowRef = useRef(false);
  const pendingBehaviorRef = useRef<ProgramScroll>('instant');

  const clearFrame = useCallback(() => {
    if (frameRef.current === null) return;
    window.cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    frameBehaviorRef.current = 'instant';
    frameForceRef.current = false;
  }, []);

  const clearUnlockTimer = useCallback(() => {
    if (unlockTimerRef.current === null) return;
    window.clearTimeout(unlockTimerRef.current);
    unlockTimerRef.current = null;
  }, []);

  const clearSuppressionTimer = useCallback(() => {
    if (suppressionTimerRef.current === null) return;
    window.clearTimeout(suppressionTimerRef.current);
    suppressionTimerRef.current = null;
    suppressScrollRef.current = false;
  }, []);

  const clearUserScrollIntent = useCallback(() => {
    if (userScrollTimerRef.current !== null) {
      window.clearTimeout(userScrollTimerRef.current);
      userScrollTimerRef.current = null;
    }
    userScrollIntentRef.current = false;
    userScrollAtBottomRef.current = false;
  }, []);

  const markUserScrollIntent = useCallback(() => {
    userScrollIntentRef.current = true;
    if (userScrollTimerRef.current !== null) window.clearTimeout(userScrollTimerRef.current);
    const generation = generationRef.current;
    userScrollTimerRef.current = window.setTimeout(() => {
      if (generation !== generationRef.current) return;
      userScrollTimerRef.current = null;
      userScrollIntentRef.current = false;
      if (!pointerScrollRef.current) {
        if (stickyRef.current && !userScrollAtBottomRef.current) stickyRef.current = false;
        userScrollAtBottomRef.current = false;
      }
      requestFrameRef.current();
    }, USER_SCROLL_INTENT_MS);
  }, []);

  const cancelProgramScroll = useCallback(() => {
    clearFrame();
    clearUnlockTimer();
    lockedRef.current = false;
    smoothRef.current = false;
    pendingFollowRef.current = false;
    pendingBehaviorRef.current = 'instant';
  }, [clearFrame, clearUnlockTimer]);

  const syncButton = useCallback(
    (distance?: number) => {
      const viewport = viewportRef.current;
      if (!viewport) {
        setShowButton(false);
        return;
      }
      const next =
        initializedRef.current &&
        !stickyRef.current &&
        (distance ?? distanceToBottom(viewport)) >=
          Math.max(BUTTON_MIN_DISTANCE, viewport.clientHeight);
      setShowButton((previous) => (previous === next ? previous : next));
    },
    [viewportRef],
  );

  const performScroll = useCallback(
    (behavior: ProgramScroll) => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      clearUnlockTimer();
      lockedRef.current = true;
      smoothRef.current = behavior === 'smooth';
      const generation = generationRef.current;
      unlockTimerRef.current = window.setTimeout(
        () => {
          if (generation !== generationRef.current) return;
          unlockTimerRef.current = null;
          lockedRef.current = false;
          if (pendingFollowRef.current) {
            const pendingBehavior = pendingBehaviorRef.current;
            pendingFollowRef.current = false;
            pendingBehaviorRef.current = 'instant';
            requestFrameRef.current(pendingBehavior);
          }
        },
        behavior === 'smooth' ? SMOOTH_LOCK_MS : INSTANT_LOCK_MS,
      );

      const top = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      if (behavior === 'smooth') {
        viewport.scrollTo({ top, behavior: 'smooth' });
      } else {
        viewport.scrollTop = top;
      }
      syncButton();
    },
    [clearUnlockTimer, syncButton, viewportRef],
  );

  const requestFrame = useCallback(
    (behavior?: ProgramScroll, force = false) => {
      if (behavior) frameBehaviorRef.current = behavior;
      if (force) frameForceRef.current = true;
      if (frameRef.current !== null) return;

      const generation = generationRef.current;
      frameRef.current = window.requestAnimationFrame(() => {
        if (generation !== generationRef.current) return;
        frameRef.current = null;
        const requestedBehavior = frameBehaviorRef.current;
        const forced = frameForceRef.current;
        frameBehaviorRef.current = 'instant';
        frameForceRef.current = false;

        const viewport = viewportRef.current;
        if (!viewport) {
          pendingFollowRef.current = false;
          syncButton();
          return;
        }
        if (!followRef.current) {
          pendingFollowRef.current = false;
          pendingBehaviorRef.current = 'instant';
          syncButton();
          return;
        }
        if (userScrollIntentRef.current || pointerScrollRef.current) {
          pendingFollowRef.current = false;
          pendingBehaviorRef.current = 'instant';
          syncButton();
          return;
        }
        if (!stickyRef.current && !forced) {
          pendingFollowRef.current = false;
          pendingBehaviorRef.current = 'instant';
          syncButton();
          return;
        }
        if (!initializedRef.current || !connectionReadyRef.current) {
          pendingFollowRef.current = false;
          syncButton();
          return;
        }
        if (lockedRef.current || smoothRef.current) {
          const alreadyPending = pendingFollowRef.current;
          pendingFollowRef.current = true;
          if (requestedBehavior === 'smooth' || !alreadyPending) {
            pendingBehaviorRef.current = requestedBehavior;
          }
          return;
        }

        pendingFollowRef.current = false;
        pendingBehaviorRef.current = 'instant';
        performScroll(requestedBehavior);
      });
    },
    [performScroll, syncButton, viewportRef],
  );
  requestFrameRef.current = requestFrame;

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const distance = distanceToBottom(viewport);
    if (suppressScrollRef.current) {
      syncButton(distance);
      return;
    }
    if (lockedRef.current || smoothRef.current) return;
    if (!userScrollIntentRef.current && !pointerScrollRef.current) {
      syncButton(distance);
      return;
    }

    userScrollAtBottomRef.current = distance <= BOTTOM_THRESHOLD;
    markUserScrollIntent();
    if (initializedRef.current) {
      if (stickyRef.current && distance > DETACH_THRESHOLD) {
        stickyRef.current = false;
        pendingFollowRef.current = false;
        pendingBehaviorRef.current = 'instant';
      } else if (!stickyRef.current && distance <= BOTTOM_THRESHOLD) {
        stickyRef.current = true;
      }
    }
    syncButton(distance);
  }, [markUserScrollIntent, syncButton, viewportRef]);

  const handleUserInput = useCallback(() => {
    cancelProgramScroll();
    clearSuppressionTimer();
    const viewport = viewportRef.current;
    userScrollAtBottomRef.current = viewport
      ? distanceToBottom(viewport) <= BOTTOM_THRESHOLD
      : false;
    markUserScrollIntent();
  }, [cancelProgramScroll, clearSuppressionTimer, markUserScrollIntent, viewportRef]);

  const handlePointerDown = useCallback(() => {
    pointerScrollRef.current = true;
    handleUserInput();
  }, [handleUserInput]);

  const handlePointerUp = useCallback(() => {
    if (!pointerScrollRef.current) return;
    pointerScrollRef.current = false;
    if (stickyRef.current && !userScrollAtBottomRef.current) stickyRef.current = false;
    clearUserScrollIntent();
    requestFrameRef.current();
  }, [clearUserScrollIntent]);

  const handleScrollEnd = useCallback(() => {
    smoothRef.current = false;
    if (userScrollIntentRef.current && stickyRef.current && !userScrollAtBottomRef.current) {
      stickyRef.current = false;
    }
    clearUserScrollIntent();
    if (!lockedRef.current && pendingFollowRef.current) {
      const pendingBehavior = pendingBehaviorRef.current;
      pendingFollowRef.current = false;
      pendingBehaviorRef.current = 'instant';
      requestFrameRef.current(pendingBehavior);
    }
  }, [clearUserScrollIntent]);

  const attachRuntime = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;

    const generation = generationRef.current;
    const onScroll = () => {
      if (generation === generationRef.current) handleScroll();
    };
    const onWheel = () => {
      if (generation === generationRef.current) handleUserInput();
    };
    const onTouchStart = () => {
      if (generation === generationRef.current) handleUserInput();
    };
    const onPointerDown = () => {
      if (generation === generationRef.current) handlePointerDown();
    };
    const onPointerUp = () => {
      if (generation === generationRef.current) handlePointerUp();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (generation === generationRef.current && SCROLL_KEYS.has(event.key)) {
        handleUserInput();
      }
    };
    const onScrollEnd = () => {
      if (generation === generationRef.current) handleScrollEnd();
    };

    viewport.addEventListener('scroll', onScroll, { passive: true });
    viewport.addEventListener('wheel', onWheel, { passive: true });
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('keydown', onKeyDown);
    viewport.addEventListener('scrollend', onScrollEnd);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);

    const observer = new ResizeObserver(() => {
      if (generation === generationRef.current) requestFrame();
    });
    observer.observe(viewport);
    const content = contentRef.current;
    if (content) observer.observe(content);

    viewportElementRef.current = viewport;
    contentElementRef.current = content;
    observerRef.current = observer;
    runtimeCleanupRef.current = () => {
      viewport.removeEventListener('scroll', onScroll);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('keydown', onKeyDown);
      viewport.removeEventListener('scrollend', onScrollEnd);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      observer.disconnect();
    };
    requestFrame();
  }, [
    contentRef,
    handlePointerDown,
    handlePointerUp,
    handleScroll,
    handleScrollEnd,
    handleUserInput,
    requestFrame,
    viewportRef,
  ]);

  const detachRuntime = useCallback(() => {
    generationRef.current += 1;
    cancelProgramScroll();
    clearSuppressionTimer();
    clearUserScrollIntent();
    pointerScrollRef.current = false;
    runtimeCleanupRef.current?.();
    runtimeCleanupRef.current = null;
    observerRef.current?.disconnect();
    observerRef.current = null;
    viewportElementRef.current = null;
    contentElementRef.current = null;
  }, [cancelProgramScroll, clearSuppressionTimer, clearUserScrollIntent]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (viewport !== viewportElementRef.current) {
      detachRuntime();
      attachRuntime();
      return;
    }
    if (content === contentElementRef.current) return;

    const observer = observerRef.current;
    if (contentElementRef.current) observer?.unobserve(contentElementRef.current);
    contentElementRef.current = content;
    if (content) observer?.observe(content);
    requestFrame();
  });

  useEffect(() => {
    if (connection !== 'ready') {
      previousConnectionRef.current = connection;
      return;
    }

    const sameSession = initializedRef.current && activeSessionIdRef.current === sessionId;
    if (sameSession) {
      const reconnected = previousConnectionRef.current !== 'ready';
      previousConnectionRef.current = 'ready';
      if (reconnected) {
        clearSuppressionTimer();
        const generation = generationRef.current;
        suppressScrollRef.current = true;
        suppressionTimerRef.current = window.setTimeout(() => {
          if (generation !== generationRef.current) return;
          suppressionTimerRef.current = null;
          suppressScrollRef.current = false;
        }, CONTENT_REPLACEMENT_GUARD_MS);
      }
      return;
    }

    previousConnectionRef.current = 'ready';
    detachRuntime();
    attachRuntime();
    initializedRef.current = true;
    activeSessionIdRef.current = sessionId;
    stickyRef.current = followRef.current ? busyRef.current : false;
    pendingFollowRef.current = false;
    pendingBehaviorRef.current = 'instant';
    syncButton();
    requestFrame('instant', true);
  }, [
    attachRuntime,
    clearSuppressionTimer,
    connection,
    detachRuntime,
    requestFrame,
    sessionId,
    syncButton,
  ]);

  useEffect(
    () => () => {
      detachRuntime();
    },
    [detachRuntime],
  );

  const forceFollow = useCallback(() => {
    clearUserScrollIntent();
    pointerScrollRef.current = false;
    stickyRef.current = true;
    pendingFollowRef.current = false;
    pendingBehaviorRef.current = 'instant';
    syncButton();
    requestFrame('instant');
  }, [clearUserScrollIntent, requestFrame, syncButton]);

  const scrollToBottom = useCallback(() => {
    clearUserScrollIntent();
    pointerScrollRef.current = false;
    stickyRef.current = true;
    pendingFollowRef.current = false;
    pendingBehaviorRef.current = 'instant';
    syncButton();
    requestFrame('smooth');
  }, [clearUserScrollIntent, requestFrame, syncButton]);

  return { showButton, forceFollow, scrollToBottom };
}

export { useStickToBottom };
