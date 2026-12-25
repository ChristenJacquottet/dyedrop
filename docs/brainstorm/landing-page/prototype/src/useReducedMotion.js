import { useSyncExternalStore } from "react";

const query = window.matchMedia("(prefers-reduced-motion: reduce)");

function listen(changed) {
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

export function useReducedMotion() {
  return useSyncExternalStore(listen, () => query.matches);
}
