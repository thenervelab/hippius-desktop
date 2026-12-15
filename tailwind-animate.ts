import plugin from "tailwindcss/plugin";

/**
 * Enter and exit animations for Radix surfaces (menus, tooltips, selects,
 * sheets): `animate-in` / `animate-out` plus the modifiers that set what they
 * animate from or to, `fade-in-0`, `zoom-out-95`, `slide-in-from-top-2`, ...
 *
 * The same class names and keyframes as the `tailwindcss-animate` plugin the
 * Drive web app uses, so its primitives port unchanged. Kept local, and only
 * this subset: the package's `duration-*`, `delay-*` and `ease-*` would also
 * set animation timing on every element that already uses those classes for
 * a transition. The animations take the default 150ms.
 */
const ENTER_TRANSFORM =
  "translate3d(var(--tw-enter-translate-x, 0), var(--tw-enter-translate-y, 0), 0) scale3d(var(--tw-enter-scale, 1), var(--tw-enter-scale, 1), var(--tw-enter-scale, 1)) rotate(var(--tw-enter-rotate, 0))";
const EXIT_TRANSFORM =
  "translate3d(var(--tw-exit-translate-x, 0), var(--tw-exit-translate-y, 0), 0) scale3d(var(--tw-exit-scale, 1), var(--tw-exit-scale, 1), var(--tw-exit-scale, 1)) rotate(var(--tw-exit-rotate, 0))";

const animate = plugin(({ addUtilities, matchUtilities, theme }) => {
  // `theme()` is typed as any config value; these three keys are flat maps.
  const themeMap = (key: "opacity" | "scale" | "translate") =>
    theme(key) as Record<string, string>;

  addUtilities({
    "@keyframes enter": {
      from: { opacity: "var(--tw-enter-opacity, 1)", transform: ENTER_TRANSFORM },
    },
    "@keyframes exit": {
      to: { opacity: "var(--tw-exit-opacity, 1)", transform: EXIT_TRANSFORM },
    },
    ".animate-in": {
      animationName: "enter",
      animationDuration: "150ms",
      "--tw-enter-opacity": "initial",
      "--tw-enter-scale": "initial",
      "--tw-enter-rotate": "initial",
      "--tw-enter-translate-x": "initial",
      "--tw-enter-translate-y": "initial",
    },
    ".animate-out": {
      animationName: "exit",
      animationDuration: "150ms",
      "--tw-exit-opacity": "initial",
      "--tw-exit-scale": "initial",
      "--tw-exit-rotate": "initial",
      "--tw-exit-translate-x": "initial",
      "--tw-exit-translate-y": "initial",
    },
  });

  matchUtilities(
    {
      "fade-in": (value) => ({ "--tw-enter-opacity": value }),
      "fade-out": (value) => ({ "--tw-exit-opacity": value }),
    },
    { values: { DEFAULT: "0", ...themeMap("opacity") } },
  );

  matchUtilities(
    {
      "zoom-in": (value) => ({ "--tw-enter-scale": value }),
      "zoom-out": (value) => ({ "--tw-exit-scale": value }),
    },
    { values: { DEFAULT: "0", ...themeMap("scale") } },
  );

  matchUtilities(
    {
      "slide-in-from-top": (value) => ({ "--tw-enter-translate-y": `-${value}` }),
      "slide-in-from-bottom": (value) => ({ "--tw-enter-translate-y": value }),
      "slide-in-from-left": (value) => ({ "--tw-enter-translate-x": `-${value}` }),
      "slide-in-from-right": (value) => ({ "--tw-enter-translate-x": value }),
      "slide-out-to-top": (value) => ({ "--tw-exit-translate-y": `-${value}` }),
      "slide-out-to-bottom": (value) => ({ "--tw-exit-translate-y": value }),
      "slide-out-to-left": (value) => ({ "--tw-exit-translate-x": `-${value}` }),
      "slide-out-to-right": (value) => ({ "--tw-exit-translate-x": value }),
    },
    { values: { DEFAULT: "100%", ...themeMap("translate") } },
  );
});

export default animate;
