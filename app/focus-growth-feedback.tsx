"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { FocusScope, PetConfirmationEvent } from "@/lib/progress-confirmation";
import type { FocusMotion } from "@/lib/rain-window-art";

/** Only a confirmed event in this visit can light up the tree or show a gain. */
export function useFocusGrowthFeedback(scope: FocusScope, event: PetConfirmationEvent | null, cancelRevision: number, motion: FocusMotion, panelOpen = false) {
  const [visible, setVisible] = useState<{ event: PetConfirmationEvent; animateAllowed: boolean } | null>(null);
  const [reduced, setReduced] = useState(false);
  const [mobile, setMobile] = useState(false);
  const lastSequence = useRef(event?.sequence ?? 0);
  const visibleRef = useRef<{ event: PetConfirmationEvent; animateAllowed: boolean } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const phone = matchMedia("(max-width: 650px)");
    const refresh = () => { setReduced(media.matches); setMobile(phone.matches); };
    refresh(); media.addEventListener("change", refresh); phone.addEventListener("change", refresh);
    return () => { media.removeEventListener("change", refresh); phone.removeEventListener("change", refresh); };
  }, []);
  useEffect(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = null; visibleRef.current = null; setVisible(null);
  }, [scope.taskId, scope.generation, scope.session, cancelRevision]);
  useEffect(() => {
    if (motion === "static" || reduced || (panelOpen && mobile)) setVisible(value => { const next = value?.animateAllowed ? { ...value, animateAllowed: false } : value; visibleRef.current = next; return next; });
  }, [motion, reduced, panelOpen, mobile]);
  useEffect(() => {
    if (!event || event.sequence <= lastSequence.current) return;
    lastSequence.current = event.sequence;
    if (event.taskId !== scope.taskId || event.generation !== scope.generation || event.session !== scope.session || document.hidden) return;
    if (visibleRef.current?.event.kind === "complete" && event.kind !== "complete") return;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    const animateAllowed = motion !== "static" && !matchMedia("(prefers-reduced-motion: reduce)").matches && !(panelOpen && matchMedia("(max-width: 650px)").matches);
    visibleRef.current = { event, animateAllowed }; setVisible(visibleRef.current);
    hideTimer.current = setTimeout(() => { hideTimer.current = null; visibleRef.current = null; setVisible(null); }, event.kind === "complete" ? 4000 : event.kind === "milestone" ? 1800 : 1200);
  }, [event?.sequence, scope.taskId, scope.generation, scope.session]);
  useEffect(() => {
    const hide = () => { if (document.hidden) { if (hideTimer.current) clearTimeout(hideTimer.current); hideTimer.current = null; visibleRef.current = null; setVisible(null); } };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); if (hideTimer.current) clearTimeout(hideTimer.current); };
  }, []);
  return { event: visible?.event ?? null, animate: !!visible?.animateAllowed && motion !== "static" && !reduced && !(panelOpen && mobile) };
}

export function FocusTreeResponse({ event, spriteStyle, root }: { event: PetConfirmationEvent; spriteStyle: CSSProperties; root: readonly [number, number] }) {
  return <span key={event.sequence} className={`focus-tree-response response-${event.kind}`} aria-hidden="true">
    <span className="focus-tree-response-image" style={{ ...spriteStyle, transformOrigin: `${root[0] * 100}% ${root[1] * 100}%` }}/>
    {event.kind === "complete" && <span className="focus-tree-sparks">{Array.from({ length: 8 }, (_, index) => <i key={index} style={{ "--spark-x": `${15 + index * 10}%`, "--spark-y": `${17 + index % 3 * 17}%`, "--spark-delay": `${index * 110}ms` } as CSSProperties}/>)}</span>}
  </span>;
}
