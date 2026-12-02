import { useEffect, useRef } from "react";

// Scroll box for capture tables: header row and first column stay fixed and the
// horizontal scrollbar sits at the bottom of the visible screen.
export default function CapWrap({ children }) {
  const ref = useRef(null);
  useEffect(() => {
    function fit() {
      const el = ref.current;
      if (!el) return;
      const top = Math.max(el.getBoundingClientRect().top, 0);
      el.style.maxHeight = Math.max(260, window.innerHeight - top - 14) + "px";
    }
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, true);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit, true);
    };
  });
  return <div ref={ref} className="capWrap">{children}</div>;
}
