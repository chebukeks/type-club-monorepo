import { useEffect, useRef, type TouchEvent as ReactTouchEvent } from "react";
import { scrollBehavior } from "../motion";

export function useBoardTouch() {
  const cancel = useRef<() => void>();
  useEffect(() => () => cancel.current?.(), []);

  return (event: ReactTouchEvent<HTMLElement>, title: string, drop: (stage: string) => void) => {
    cancel.current?.();
    const card = event.currentTarget;
    const lanes = card.closest<HTMLElement>(".tc-lanes");
    if (!lanes || getComputedStyle(lanes).scrollSnapType !== "x mandatory" ||
        event.touches.length !== 1 || (event.target as Element).closest("button, select, input")) return;

    const { clientX: x, clientY: y } = event.touches[0];
    const preview = document.createElement("div");
    preview.className = "pm-drag-preview";
    preview.textContent = title;
    const listeners = new AbortController();
    const { signal } = listeners;
    let target: HTMLElement | undefined;
    let direction = 0;
    let timer: number;

    function position(px: number, py: number) {
      preview.style.transform = `translate(${px}px, ${py - 26}px) translate(-50%, -100%) rotate(-3deg)`;
    }

    function select(column?: HTMLElement) {
      target?.removeAttribute("data-drop");
      target = column;
      target?.setAttribute("data-drop", "");
    }

    const turn = () => {
      const next = direction > 0 ? target?.nextElementSibling : target?.previousElementSibling;
      if (!(next instanceof HTMLElement)) return;
      select(next);
      const rect = next.getBoundingClientRect();
      const bounds = lanes.getBoundingClientRect();
      lanes.scrollTo({
        left: lanes.scrollLeft + rect.left - bounds.left + (rect.width - bounds.width) / 2,
        behavior: scrollBehavior(),
      });
      timer = window.setTimeout(turn, 800);
    };

    function reset() {
      window.clearTimeout(timer);
      listeners.abort();
      preview.remove();
      card.removeAttribute("data-lifted");
      select();
      cancel.current = undefined;
    }

    cancel.current = reset;
    timer = window.setTimeout(() => {
      if (!card.isConnected) return reset();
      card.setAttribute("data-lifted", "");
      select(card.closest<HTMLElement>("[data-stage]") ?? undefined);
      position(x, y);
      document.body.append(preview);
    }, 350);

    // Keep native swipe and vertical scrolling until the long press succeeds.
    card.addEventListener("touchmove", (e: TouchEvent) => {
      if (e.touches.length !== 1 || !e.cancelable) return reset();
      const { clientX: px, clientY: py } = e.touches[0];
      if (!preview.isConnected) {
        if (Math.hypot(px - x, py - y) > 8) reset();
        return;
      }
      e.preventDefault();
      position(px, py);
      const bounds = lanes.getBoundingClientRect();
      const inside = py >= bounds.top && py <= bounds.bottom;
      const edge = !inside ? 0 : px < bounds.left + 32 ? -1 : px > bounds.right - 32 ? 1 : 0;
      if (edge !== direction) {
        window.clearTimeout(timer);
        direction = edge;
        if (edge) timer = window.setTimeout(turn, 300);
      }
    }, { signal, passive: false });
    card.addEventListener("touchend", (e: TouchEvent) => {
      if (preview.isConnected) e.preventDefault();
      const stage = target?.dataset.stage;
      const { clientY } = e.changedTouches[0];
      const bounds = lanes.getBoundingClientRect();
      reset();
      if (stage && clientY >= bounds.top && clientY <= bounds.bottom) drop(stage);
    }, { signal, passive: false });
    card.addEventListener("selectstart", e => e.preventDefault(), { signal });
    card.addEventListener("contextmenu", e => e.preventDefault(), { signal });
    card.addEventListener("touchcancel", reset, { signal });
    window.addEventListener("touchstart", e => { if (e.touches.length > 1) reset(); }, { signal });
    window.addEventListener("blur", reset, { signal });
  };
}
