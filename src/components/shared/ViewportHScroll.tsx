import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

type ScrollTarget = {
  id: number;
  el: HTMLElement;
  /** Boost while hovered / focused so the correct table owns the bar. */
  priority: number;
};

type ViewportHScrollContextValue = {
  register: (el: HTMLElement) => number;
  unregister: (id: number) => void;
  setPriority: (id: number, priority: number) => void;
};

const ViewportHScrollContext =
  createContext<ViewportHScrollContextValue | null>(null);

let nextTargetId = 1;

function hasHorizontalOverflow(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth + 1;
}

function visibilityScore(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  const vh = window.innerHeight || 1;
  const vw = window.innerWidth || 1;
  const visibleH = Math.max(
    0,
    Math.min(rect.bottom, vh) - Math.max(rect.top, 0)
  );
  const visibleW = Math.max(
    0,
    Math.min(rect.right, vw) - Math.max(rect.left, 0)
  );
  if (visibleH <= 0 || visibleW <= 0) return 0;
  const area = Math.max(1, rect.width * rect.height);
  return (visibleH * visibleW) / area;
}

/**
 * App-level provider: one viewport-fixed H-scrollbar shared by all registered
 * ledger scroll containers. Active target = most visible overflowing container
 * (hover/focus boosts priority).
 */
export function ViewportHScrollProvider({ children }: { children: ReactNode }) {
  const targetsRef = useRef<Map<number, ScrollTarget>>(new Map());
  const barRef = useRef<HTMLDivElement | null>(null);
  const syncingRef = useRef(false);
  const activeIdRef = useRef<number | null>(null);
  const [registryVersion, setRegistryVersion] = useState(0);

  const [activeEl, setActiveEl] = useState<HTMLElement | null>(null);
  const [needsBar, setNeedsBar] = useState(false);
  const [scrollWidth, setScrollWidth] = useState(0);
  const [box, setBox] = useState({ left: 0, width: 0 });

  const recompute = useCallback(() => {
    let best: ScrollTarget | null = null;
    let bestScore = -1;

    for (const target of targetsRef.current.values()) {
      if (!target.el.isConnected) continue;
      if (!hasHorizontalOverflow(target.el)) continue;
      const visible = visibilityScore(target.el);
      if (visible <= 0.02) continue;
      const score = visible * 10 + target.priority;
      if (score > bestScore) {
        bestScore = score;
        best = target;
      }
    }

    const el = best?.el ?? null;
    activeIdRef.current = best?.id ?? null;
    setActiveEl(el);

    if (!el) {
      setNeedsBar(false);
      return;
    }

    const rect = el.getBoundingClientRect();
    setNeedsBar(true);
    setScrollWidth(el.scrollWidth);
    const nextLeft = Math.round(rect.left);
    const nextWidth = Math.round(el.clientWidth);
    // Only update state when geometry changes (avoids re-rendering on every scroll frame).
    setBox((prev) =>
      prev.left === nextLeft && prev.width === nextWidth
        ? prev
        : { left: nextLeft, width: nextWidth }
    );

    const bar = barRef.current;
    if (bar && !syncingRef.current) {
      bar.scrollLeft = el.scrollLeft;
    }
  }, []);

  const register = useCallback(
    (el: HTMLElement) => {
      const id = nextTargetId++;
      targetsRef.current.set(id, { id, el, priority: 0 });
      el.dataset.viewportHscrollId = String(id);
      el.classList.add('viewport-hscroll-target');
      setRegistryVersion((n) => n + 1);
      requestAnimationFrame(recompute);
      return id;
    },
    [recompute]
  );

  const unregister = useCallback(
    (id: number) => {
      const target = targetsRef.current.get(id);
      if (target) {
        target.el.classList.remove(
          'viewport-hscroll-target',
          'viewport-hscroll-target--active'
        );
        delete target.el.dataset.viewportHscrollId;
      }
      targetsRef.current.delete(id);
      if (activeIdRef.current === id) {
        activeIdRef.current = null;
        setActiveEl(null);
        setNeedsBar(false);
      }
      setRegistryVersion((n) => n + 1);
      requestAnimationFrame(recompute);
    },
    [recompute]
  );

  const setPriority = useCallback(
    (id: number, priority: number) => {
      const target = targetsRef.current.get(id);
      if (!target) return;
      target.priority = priority;
      recompute();
    },
    [recompute]
  );

  const ctx = useMemo(
    () => ({ register, unregister, setPriority }),
    [register, unregister, setPriority]
  );

  // Mark active target for padding / styling.
  useEffect(() => {
    for (const target of targetsRef.current.values()) {
      target.el.classList.toggle(
        'viewport-hscroll-target--active',
        needsBar && target.el === activeEl
      );
    }
  }, [activeEl, needsBar]);

  // Observe size / content changes on all registered targets.
  useEffect(() => {
    const ro = new ResizeObserver(() => recompute());
    for (const target of targetsRef.current.values()) {
      ro.observe(target.el);
      const table = target.el.querySelector('table');
      if (table) ro.observe(table);
    }
    window.addEventListener('resize', recompute);
    const onScroll = () => recompute();
    // Bubble-phase only — avoid fighting the fixed bar's own scroll events.
    window.addEventListener('scroll', onScroll, { passive: true });
    recompute();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', recompute);
      window.removeEventListener('scroll', onScroll);
    };
  }, [registryVersion, recompute]);

  // Sync active target ↔ fixed bar.
  useEffect(() => {
    const tableEl = activeEl;
    const barEl = barRef.current;
    if (!tableEl || !barEl || !needsBar) return;

    const syncFromTable = () => {
      if (syncingRef.current) return;
      if (Math.abs(barEl.scrollLeft - tableEl.scrollLeft) < 1) return;
      syncingRef.current = true;
      barEl.scrollLeft = tableEl.scrollLeft;
      syncingRef.current = false;
    };

    const syncFromBar = () => {
      if (syncingRef.current) return;
      if (Math.abs(tableEl.scrollLeft - barEl.scrollLeft) < 1) return;
      syncingRef.current = true;
      tableEl.scrollLeft = barEl.scrollLeft;
      syncingRef.current = false;
    };

    tableEl.addEventListener('scroll', syncFromTable, { passive: true });
    barEl.addEventListener('scroll', syncFromBar, { passive: true });
    barEl.scrollLeft = tableEl.scrollLeft;

    return () => {
      tableEl.removeEventListener('scroll', syncFromTable);
      barEl.removeEventListener('scroll', syncFromBar);
    };
  }, [activeEl, needsBar, scrollWidth, box.left, box.width]);

  // Shift+wheel on active target → horizontal scroll.
  useEffect(() => {
    const el = activeEl;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.deltaY === 0) return;
      if (!hasHorizontalOverflow(el)) return;
      const maxLeft = el.scrollWidth - el.clientWidth;
      const nextLeft = Math.min(
        maxLeft,
        Math.max(0, el.scrollLeft + event.deltaY)
      );
      if (nextLeft === el.scrollLeft) return;
      event.preventDefault();
      el.scrollLeft = nextLeft;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeEl]);

  const barVisible = needsBar && box.width > 0;

  const bar = (
    <div
      ref={barRef}
      className="viewport-fixed-hscroll"
      style={
        {
          left: box.left,
          width: box.width,
          visibility: barVisible ? 'visible' : 'hidden',
          pointerEvents: barVisible ? 'auto' : 'none',
        } satisfies CSSProperties
      }
      aria-hidden="true"
    >
      <div
        style={{
          width: Math.max(scrollWidth, box.width),
          height: 1,
        }}
      />
    </div>
  );

  return (
    <ViewportHScrollContext.Provider value={ctx}>
      {children}
      {typeof document !== 'undefined'
        ? createPortal(bar, document.body)
        : null}
    </ViewportHScrollContext.Provider>
  );
}

/**
 * Register an existing scroll element (when a wrapper component is awkward).
 */
export function useViewportHScrollTarget(
  ref: RefObject<HTMLElement | null>,
  enabled = true
) {
  const ctx = useContext(ViewportHScrollContext);
  const idRef = useRef<number | null>(null);

  useEffect(() => {
    if (!ctx || !enabled) return;
    const el = ref.current;
    if (!el) return;
    const id = ctx.register(el);
    idRef.current = id;

    const boost = () => ctx.setPriority(id, 5);
    const clear = () => ctx.setPriority(id, 0);
    el.addEventListener('pointerenter', boost);
    el.addEventListener('focusin', boost);
    el.addEventListener('pointerleave', clear);
    el.addEventListener('focusout', clear);

    return () => {
      el.removeEventListener('pointerenter', boost);
      el.removeEventListener('focusin', boost);
      el.removeEventListener('pointerleave', clear);
      el.removeEventListener('focusout', clear);
      ctx.unregister(id);
      idRef.current = null;
    };
  }, [ctx, enabled, ref]);
}

type LedgerScrollAreaProps = HTMLAttributes<HTMLDivElement> & {
  /** `both` = overflow-auto; `x` = overflow-x-auto (vertical left to parent). */
  axis?: 'both' | 'x';
  children: ReactNode;
};

/**
 * Drop-in scroll wrapper for ledger tables — registers with the global
 * viewport-fixed horizontal scrollbar.
 */
export function LedgerScrollArea({
  axis = 'both',
  className = '',
  children,
  onPointerEnter,
  onPointerLeave,
  ...rest
}: LedgerScrollAreaProps) {
  const ctx = useContext(ViewportHScrollContext);
  const ref = useRef<HTMLDivElement | null>(null);
  const idRef = useRef<number | null>(null);

  useEffect(() => {
    if (!ctx) return;
    const el = ref.current;
    if (!el) return;
    const id = ctx.register(el);
    idRef.current = id;
    return () => {
      ctx.unregister(id);
      idRef.current = null;
    };
  }, [ctx]);

  const overflowClass = axis === 'x' ? 'overflow-x-auto' : 'overflow-auto';

  return (
    <div
      ref={ref}
      className={`ledger-scroll viewport-hscroll-target min-w-0 ${overflowClass} ${className}`}
      onPointerEnter={(event) => {
        if (ctx && idRef.current != null) ctx.setPriority(idRef.current, 5);
        onPointerEnter?.(event);
      }}
      onPointerLeave={(event) => {
        if (ctx && idRef.current != null) ctx.setPriority(idRef.current, 0);
        onPointerLeave?.(event);
      }}
      {...rest}
    >
      {children}
    </div>
  );
}
