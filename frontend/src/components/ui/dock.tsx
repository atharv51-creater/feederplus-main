import {
  motion,
  MotionValue,
  useMotionValue,
  useSpring,
  useTransform,
  type SpringOptions,
  AnimatePresence,
} from "framer-motion";
import React, {
  Children,
  cloneElement,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "../../lib/utils";

const DOCK_HEIGHT = 88;
const DEFAULT_MAGNIFICATION = 50;
const DEFAULT_DISTANCE = 110;
const DEFAULT_PANEL_HEIGHT = 46;

type DockProps = {
  children: React.ReactNode;
  className?: string;
  distance?: number;
  panelHeight?: number;
  magnification?: number;
  spring?: SpringOptions;
  align?: "top" | "bottom";
};

type DockItemProps = {
  className?: string;
  children: React.ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
  ariaCurrent?: "page" | undefined;
};

type DockLabelProps = {
  className?: string;
  children: React.ReactNode;
  placement?: "top" | "bottom";
};

type DockIconProps = {
  className?: string;
  children: React.ReactNode;
};

type DockInjectedProps = {
  width?: MotionValue<number>;
  isHovered?: MotionValue<number>;
};

type DocContextType = {
  mouseX: MotionValue<number>;
  spring: SpringOptions;
  magnification: number;
  distance: number;
};

type DockProviderProps = {
  children: React.ReactNode;
  value: DocContextType;
};

const DockContext = createContext<DocContextType | undefined>(undefined);

function DockProvider({ children, value }: DockProviderProps) {
  return <DockContext.Provider value={value}>{children}</DockContext.Provider>;
}

function useDock() {
  const context = useContext(DockContext);
  if (!context) {
    throw new Error("useDock must be used within a DockProvider");
  }
  return context;
}

function Dock({
  children,
  className,
  spring = { mass: 0.1, stiffness: 180, damping: 14 },
  magnification = DEFAULT_MAGNIFICATION,
  distance = DEFAULT_DISTANCE,
  panelHeight = DEFAULT_PANEL_HEIGHT,
  align = "top",
}: DockProps) {
  const mouseX = useMotionValue(Infinity);
  const isHovered = useMotionValue(0);

  const maxHeight = useMemo(() => {
    return Math.max(DOCK_HEIGHT, magnification + 20);
  }, [magnification]);

  const heightRow = useTransform(isHovered, [0, 1], [panelHeight, maxHeight]);
  const height = useSpring(heightRow, spring);

  return (
    <motion.div
      style={{
        height: align === "top" ? panelHeight : height,
        scrollbarWidth: "none",
      }}
      className={cn(
        "mx-2 flex max-w-full overflow-visible",
        align === "top" ? "items-center" : "items-end"
      )}
    >
      <motion.div
        onMouseMove={({ pageX }) => {
          isHovered.set(1);
          mouseX.set(pageX);
        }}
        onMouseLeave={() => {
          isHovered.set(0);
          mouseX.set(Infinity);
        }}
        className={cn(
          "mx-auto flex w-fit gap-2 rounded-full bg-white/95 backdrop-blur-md border border-[#E0E3E7] px-1.5 shadow-sm items-center",
          className
        )}
        style={{ height: panelHeight }}
        role="toolbar"
        aria-label="Role switcher dock"
      >
        <DockProvider value={{ mouseX, spring, distance, magnification }}>
          {children}
        </DockProvider>
      </motion.div>
    </motion.div>
  );
}

function DockItem({
  children,
  className,
  onClick,
  ariaLabel,
  ariaCurrent,
}: DockItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { distance, magnification, mouseX, spring } = useDock();
  const isHovered = useMotionValue(0);

  const mouseDistance = useTransform(mouseX, (val) => {
    const domRect = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 };
    return val - domRect.x - domRect.width / 2;
  });

  const widthTransform = useTransform(
    mouseDistance,
    [-distance, 0, distance],
    [36, magnification, 36]
  );

  const width = useSpring(widthTransform, spring);

  return (
    <motion.div
      ref={ref}
      style={{ width }}
      whileTap={{ scale: 0.92 }}
      onHoverStart={() => isHovered.set(1)}
      onHoverEnd={() => isHovered.set(0)}
      onFocus={() => isHovered.set(1)}
      onBlur={() => isHovered.set(0)}
      onClick={onClick}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && onClick) {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "relative inline-flex items-center justify-center cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]",
        className
      )}
      tabIndex={0}
      role="button"
      aria-label={ariaLabel}
      aria-current={ariaCurrent}
    >
      {Children.map(children, (child) =>
        React.isValidElement<DockInjectedProps>(child)
          ? cloneElement(child, { width, isHovered })
          : child
      )}
    </motion.div>
  );
}

function DockLabel({ children, className, placement = "bottom", ...rest }: DockLabelProps) {
  const restProps = rest as DockInjectedProps;
  const isHovered = restProps.isHovered;
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    if (!isHovered) return;
    const unsubscribe = isHovered.on("change", (latest) => {
      setIsVisible(latest === 1);
    });
    return () => unsubscribe();
  }, [isHovered]);

  const yOffset = placement === "bottom" ? 6 : -10;

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: 0, scale: 0.95 }}
          animate={{ opacity: 1, y: yOffset, scale: 1 }}
          exit={{ opacity: 0, y: 0, scale: 0.95 }}
          transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
          className={cn(
            "pointer-events-none absolute left-1/2 z-50 w-fit whitespace-pre rounded-full border border-[#E0E3E7] bg-white/95 backdrop-blur-sm px-2.5 py-0.5 text-[11px] font-semibold text-[#202124] shadow-sm",
            placement === "bottom" ? "-bottom-7" : "-top-7",
            className
          )}
          role="tooltip"
          style={{ x: "-50%" }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function DockIcon({ children, className, ...rest }: DockIconProps) {
  const restProps = rest as DockInjectedProps;
  const width = restProps.width;
  const fallbackWidth = useMotionValue(36);
  const widthTransform = useTransform(width ?? fallbackWidth, (val) => val * 0.48);

  return (
    <motion.div
      style={{ width: widthTransform }}
      className={cn("flex items-center justify-center", className)}
    >
      {children}
    </motion.div>
  );
}

export { Dock, DockIcon, DockItem, DockLabel };
