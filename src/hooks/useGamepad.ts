import { useCallback, useEffect, useRef, useState } from 'react';

interface UseGamepadOptions {
  choiceCount: number;
  disabled?: boolean;
  onSelectChoice: (index: number) => void;
  onToggleJsonDrawer: () => void;
  onSkipVoice?: () => void;
  onPttStart?: () => void;
  onPttEnd?: () => void;
}

export interface UseGamepadResult {
  connected: boolean;
  gamepadName: string | null;
  selectedIndex: number;
  setSelectedIndex: (index: number) => void;
  triggerRumble: (intensity?: 'med' | 'high') => void;
}

export function useGamepad({
  choiceCount,
  disabled = false,
  onSelectChoice,
  onToggleJsonDrawer,
  onSkipVoice,
  onPttStart,
  onPttEnd,
}: UseGamepadOptions): UseGamepadResult {
  const [connected, setConnected] = useState(false);
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const prevButtonsRef = useRef<boolean[]>([]);
  const prevAxisDirRef = useRef<-1 | 0 | 1>(0);
  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;

  const callbacksRef = useRef({
    onSelectChoice,
    onToggleJsonDrawer,
    onSkipVoice,
    onPttStart,
    onPttEnd,
    disabled,
    choiceCount,
  });
  callbacksRef.current = {
    onSelectChoice,
    onToggleJsonDrawer,
    onSkipVoice,
    onPttStart,
    onPttEnd,
    disabled,
    choiceCount,
  };

  const triggerRumble = useCallback((intensity: 'med' | 'high' = 'high') => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }
    try {
      const pads = navigator.getGamepads();
      for (const pad of pads) {
        if (!pad) continue;
        const actuator = (
          pad as Gamepad & {
            vibrationActuator?: {
              playEffect?: (
                type: string,
                params: {
                  startDelay: number;
                  duration: number;
                  weakMagnitude: number;
                  strongMagnitude: number;
                }
              ) => Promise<void>;
            };
          }
        ).vibrationActuator;
        if (actuator && typeof actuator.playEffect === 'function') {
          void actuator.playEffect('dual-rumble', {
            startDelay: 0,
            duration: intensity === 'high' ? 320 : 140,
            weakMagnitude: intensity === 'high' ? 0.65 : 0.3,
            strongMagnitude: intensity === 'high' ? 0.9 : 0.45,
          });
        }
      }
    } catch {
      // Ignore unsupported haptic implementations
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    const syncConnection = () => {
      const pads = navigator.getGamepads();
      const active = Array.from(pads).find((p): p is Gamepad => Boolean(p && p.connected));
      setConnected(Boolean(active));
      setGamepadName(active ? active.id : null);
    };

    syncConnection();
    window.addEventListener('gamepadconnected', syncConnection);
    window.addEventListener('gamepaddisconnected', syncConnection);

    let rafId = 0;

    const poll = () => {
      const pads = navigator.getGamepads();
      const pad = Array.from(pads).find((p): p is Gamepad => Boolean(p && p.connected));

      if (pad) {
        if (!connected) {
          setConnected(true);
          setGamepadName(pad.id);
        }

        const {
          choiceCount: count,
          disabled: isDisabled,
          onSelectChoice: confirm,
          onToggleJsonDrawer: toggleDrawer,
          onSkipVoice: skipVoice,
          onPttStart: startPtt,
          onPttEnd: endPtt,
        } = callbacksRef.current;

        const buttons = pad.buttons.map((b) => b.pressed);
        const prev = prevButtonsRef.current;
        const justPressed = (idx: number) => Boolean(buttons[idx] && !prev[idx]);
        const justReleased = (idx: number) => Boolean(!buttons[idx] && prev[idx]);

        // D-pad Up (12) / Down (13) or Left Stick Y (axis 1)
        const axisY = pad.axes[1] ?? 0;
        const axisDir: -1 | 0 | 1 = axisY < -0.55 ? -1 : axisY > 0.55 ? 1 : 0;
        const axisJustMoved = axisDir !== 0 && prevAxisDirRef.current === 0;
        prevAxisDirRef.current = axisDir;

        if (count > 0) {
          if (justPressed(12) || (axisJustMoved && axisDir === -1)) {
            setSelectedIndex((curr) => (curr - 1 + count) % count);
          } else if (justPressed(13) || (axisJustMoved && axisDir === 1)) {
            setSelectedIndex((curr) => (curr + 1) % count);
          }
        }

        // A / Cross (button 0) confirms choice
        if (justPressed(0) && !isDisabled && count > 0) {
          confirm(selectedIndexRef.current % count);
        }

        // B / Circle (button 1) skips current voice line
        if (justPressed(1)) {
          skipVoice?.();
        }

        // X / Square (button 2) hold-to-talk PTT
        if (justPressed(2) && !isDisabled) {
          startPtt?.();
        } else if (justReleased(2)) {
          endPtt?.();
        }

        // Y / Triangle (button 3) or Start (button 9) toggles Live JSON drawer
        if (justPressed(3) || justPressed(9)) {
          toggleDrawer();
        }

        prevButtonsRef.current = buttons;
      }

      rafId = window.requestAnimationFrame(poll);
    };

    rafId = window.requestAnimationFrame(poll);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', syncConnection);
      window.removeEventListener('gamepaddisconnected', syncConnection);
    };
  }, [connected]);

  return {
    connected,
    gamepadName,
    selectedIndex,
    setSelectedIndex,
    triggerRumble,
  };
}
