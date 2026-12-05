/**
 * Shared animation building blocks (built on `motion`).
 *
 * - RevealGroup: staggers its child <Card>s in when the group scrolls into view
 * - AnimatedNumber / RollingNumber: count-up and slot-machine style numbers
 * - SplitText: word-by-word heading reveal
 * - InteractiveCard: 3D tilt + cursor spotlight on hover
 * - ChartFrame: mounts a chart only once visible, so its draw-in animation is seen
 * - Confetti: a small particle burst
 * - Modal: spring dialog that zooms out of the element that opened it
 */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AnimatePresence,
  animate,
  motion,
  stagger,
  useInView,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type HTMLMotionProps,
  type Variants,
} from "motion/react";

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const SPRING = { type: "spring", stiffness: 380, damping: 32 } as const;

function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** Variants for anything that should rise into place inside a RevealGroup. */
export const itemVariants: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.2, ease: EASE_OUT } },
};

/** Slide in from the left — for list rows. Pass the row index as `custom`. */
export const rowVariants: Variants = {
  hidden: { opacity: 0, x: -10 },
  show: (i: number = 0) => ({ opacity: 1, x: 0, transition: { delay: Math.min(i, 8) * 0.015, duration: 0.18, ease: EASE_OUT } }),
};

/** Returns a ref + the variant label to animate to, flipping to "show" once in view. */
export function useReveal<T extends Element>() {
  const ref = useRef<T>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -8% 0px" });
  return { ref, state: inView ? "show" : "hidden" } as const;
}

/**
 * Wrap a grid/section: every descendant using `itemVariants` (all Cards do)
 * animates in with a stagger the first time the section becomes visible.
 */
export function RevealGroup({
  children,
  className,
  gap = 0.02,
  delay = 0,
  ...rest
}: HTMLMotionProps<"div"> & { gap?: number; delay?: number }) {
  const { ref, state } = useReveal<HTMLDivElement>();
  return (
    <motion.div
      ref={ref}
      className={className}
      initial="hidden"
      animate={state}
      variants={{ hidden: {}, show: { transition: { delayChildren: stagger(gap, { startDelay: delay }) } } }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

/** Counts up to `value` when it scrolls into view, and tweens on every change. */
export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  duration = 0.45,
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -40px 0px" });
  const mv = useMotionValue(value); // show the real number at once; only later changes tween
  const text = useTransform(mv, (v) => `${prefix}${v.toFixed(decimals)}${suffix}`);

  useEffect(() => {
    if (!inView) return;
    const controls = animate(mv, value, reduce ? { duration: 0 } : { duration, ease: EASE_OUT });
    return () => controls.stop();
  }, [inView, value, reduce, duration, mv]);

  return (
    <motion.span ref={ref} className={cx("tabular", className)}>
      {text}
    </motion.span>
  );
}

/** Each new value slides in vertically (up when it grows, down when it shrinks). */
export function RollingNumber({ value, className }: { value: number | string; className?: string }) {
  const prev = useRef(value);
  const dir = typeof value === "number" && typeof prev.current === "number" && value < prev.current ? -1 : 1;
  useEffect(() => {
    prev.current = value;
  }, [value]);
  return (
    <span className={cx("relative inline-grid overflow-hidden align-bottom tabular", className)}>
      <AnimatePresence initial={false} custom={dir}>
        <motion.span
          key={String(value)}
          custom={dir}
          variants={{
            enter: (d: number) => ({ y: `${d * 90}%`, opacity: 0, filter: "blur(2px)" }),
            center: { y: "0%", opacity: 1, filter: "blur(0px)" },
            exit: (d: number) => ({ y: `${-d * 90}%`, opacity: 0, filter: "blur(2px)" }),
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          style={{ gridArea: "1 / 1" }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Word-by-word rise for headings. */
export function SplitText({ text, delay = 0, className }: { text: string; delay?: number; className?: string }) {
  const words = text.split(" ");
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {words.map((w, i) => (
          <span key={`${w}-${i}`}>
            <span className="-mb-[0.14em] inline-block overflow-hidden pb-[0.14em] align-bottom">
              <motion.span
                className="inline-block"
                initial={{ y: "105%", rotate: 4 }}
                animate={{ y: "0%", rotate: 0 }}
                transition={{ delay: Math.min(delay, 0.1) + i * 0.02, duration: 0.3, ease: EASE_OUT }}
              >
                {w}
              </motion.span>
            </span>
            {i < words.length - 1 && " "}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Card with a cursor-following spotlight and a gentle 3D tilt (mouse only). */
export function InteractiveCard({
  children,
  className,
  tilt = 5,
  ...rest
}: Omit<HTMLMotionProps<"div">, "children"> & { children?: ReactNode; tilt?: number }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const px = useMotionValue(-400);
  const py = useMotionValue(-400);
  const rx = useSpring(0, { stiffness: 260, damping: 22 });
  const ry = useSpring(0, { stiffness: 260, damping: 22 });
  const spotlight = useMotionTemplate`radial-gradient(320px circle at ${px}px ${py}px, var(--spot), transparent 65%)`;

  return (
    <motion.div
      ref={ref}
      variants={itemVariants}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || !ref.current) return;
        const r = ref.current.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        px.set(x);
        py.set(y);
        if (!reduce) {
          ry.set((x / r.width - 0.5) * 2 * tilt);
          rx.set(-(y / r.height - 0.5) * 2 * tilt);
        }
      }}
      onPointerLeave={() => {
        rx.set(0);
        ry.set(0);
      }}
      style={{ rotateX: rx, rotateY: ry, transformPerspective: 900 }}
      className={cx(
        "group/card relative overflow-hidden rounded-2xl border border-line bg-surface shadow-card transition-[border-color,box-shadow] duration-300 hover:shadow-xl hover:shadow-indigo-500/5",
        className,
      )}
      {...rest}
    >
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
        style={{ background: spotlight }}
      />
      <div className="relative h-full">{children}</div>
    </motion.div>
  );
}

/** Renders the chart only after it scrolls into view, so its draw-in animation is visible. */
export function ChartFrame({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -60px 0px" });
  return (
    <div ref={ref} className={className}>
      {inView ? children : null}
    </div>
  );
}

const CONFETTI_COLORS = ["#6366f1", "#a855f7", "#10b981", "#f59e0b", "#0ea5e9", "#ec4899", "#f43f5e"];

/** Particle burst from the centre of its (relative) parent. Change `fire` to replay. */
export function Confetti({ fire, count = 34, spread = 170 }: { fire: number; count?: number; spread?: number }) {
  const reduce = useReducedMotion();
  const parts = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
        const dist = spread * (0.45 + Math.random() * 0.6);
        return {
          x: Math.cos(angle) * dist,
          y: Math.sin(angle) * dist - 30,
          fall: 60 + Math.random() * 80,
          rotate: (Math.random() - 0.5) * 720,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          w: 5 + Math.random() * 5,
          h: 8 + Math.random() * 7,
          round: Math.random() > 0.7,
          dur: 1.1 + Math.random() * 0.6,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fire, count, spread],
  );
  if (!fire || reduce) return null;
  return (
    <div key={fire} aria-hidden className="pointer-events-none absolute inset-0 z-20 overflow-visible">
      {parts.map((p, i) => (
        <motion.span
          key={i}
          className="absolute top-1/2 left-1/2"
          style={{ width: p.w, height: p.round ? p.w : p.h, background: p.color, borderRadius: p.round ? 999 : 2 }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 0.4 }}
          animate={{ x: p.x, y: [0, p.y, p.y + p.fall], opacity: [1, 1, 0], rotate: p.rotate, scale: 1 }}
          transition={{ duration: p.dur, ease: [0.15, 0.7, 0.3, 1], times: [0, 0.45, 1] }}
        />
      ))}
    </div>
  );
}

/** Dialog that springs out of `origin` (a viewport point, e.g. the clicked cell). */
export function Modal({
  open,
  onClose,
  origin,
  children,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  origin?: { x: number; y: number } | null;
  children: ReactNode;
  labelledBy?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const dx = origin ? origin.x - window.innerWidth / 2 : 0;
  const dy = origin ? origin.y - window.innerHeight / 2 : 40;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70] grid place-items-center p-4">
          <motion.div
            className="absolute inset-0 bg-black/45 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={onClose}
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            className="relative w-full max-w-md overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl"
            initial={{ opacity: 0, scale: 0.3, x: dx, y: dy }}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={{ opacity: 0, scale: 0.3, x: dx, y: dy }}
            transition={{ type: "spring", stiffness: 340, damping: 30 }}
          >
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
