import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";

const SIDEBAR_MIN = 260;

export const DEFAULT_SIDEBAR_WIDTH = 520;

/** The sidebar may take up to half of the viewport. */
function maxSidebarWidth(): number {
  return Math.max(SIDEBAR_MIN, Math.floor(window.innerWidth / 2));
}

export function clampSidebarWidth(width: number): number {
  return Math.max(SIDEBAR_MIN, Math.min(maxSidebarWidth(), width));
}

interface ResizeDividerProps {
  sidebarWidth: number;
  onWidthPreview: (width: number | null) => void;
  onWidthChange: (width: number) => void;
}

export function ResizeDivider({ sidebarWidth, onWidthPreview, onWidthChange }: ResizeDividerProps) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    restoreBody: () => void;
  } | null>(null);

  useEffect(() => () => dragRef.current?.restoreBody(), []);

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    drag.restoreBody();
    onWidthPreview(null);
    if (commit) {
      onWidthChange(clampSidebarWidth(drag.startWidth + drag.startX - event.clientX));
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const { style } = document.body;
    const { cursor, userSelect } = style;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: sidebarWidth,
      restoreBody() {
        style.cursor = cursor;
        style.userSelect = userSelect;
      },
    };
    style.cursor = "col-resize";
    style.userSelect = "none";
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    const { startX, startWidth } = dragRef.current;
    onWidthPreview(clampSidebarWidth(startWidth + startX - e.clientX));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={sidebarWidth}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={maxSidebarWidth()}
      tabIndex={0}
      onKeyDown={(e) => {
        if (dragRef.current) return;
        let width: number;
        if (e.key === "ArrowLeft") width = sidebarWidth + 16;
        else if (e.key === "ArrowRight") width = sidebarWidth - 16;
        else if (e.key === "Home") width = SIDEBAR_MIN;
        else if (e.key === "End") width = maxSidebarWidth();
        else return;
        e.preventDefault();
        onWidthChange(clampSidebarWidth(width));
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e, true)}
      onPointerCancel={(e) => endDrag(e, false)}
      onLostPointerCapture={(e) => endDrag(e, false)}
      className="group relative z-30 hidden w-0 shrink-0 touch-none select-none lg:block"
    >
      <div className="absolute inset-y-0 -left-1.5 w-3 cursor-col-resize">
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/10 transition-[width,background-color] duration-150 group-hover:w-[3px] group-hover:bg-blue-500/70 group-focus-visible:w-[3px] group-focus-visible:bg-blue-500/70" />
      </div>
    </div>
  );
}
