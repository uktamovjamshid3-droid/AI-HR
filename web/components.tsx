import { useEffect, useRef, type ReactNode } from "react";
import { X, Check, AlertCircle } from "lucide-react";

export function Signal({
  level = 0,
  state = "idle",
  large = false,
}: {
  level?: number;
  state?: string;
  large?: boolean;
}) {
  return (
    <div
      className={`signal ${large ? "large" : ""} ${state}`}
      aria-hidden="true"
    >
      {Array.from({ length: 41 }, (_, i) => {
        const envelope = Math.pow(Math.max(0, 1 - Math.abs(i - 20) / 21), 0.7);
        const height = Math.max(
          3,
          level * 450 * envelope * (0.35 + 0.65 * Math.abs(Math.sin(i * 1.8))),
        );
        return <span key={i} style={{ height: `${height}px` }} />;
      })}
    </div>
  );
}
export function Pill({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "error" | "success";
}) {
  return (
    <div
      className={`notice ${tone}`}
      role={tone === "error" ? "alert" : undefined}
    >
      {tone === "success" ? <Check size={17} /> : <AlertCircle size={17} />}
      <div>{children}</div>
    </div>
  );
}
export function Dialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      aria-labelledby="dialog-title"
    >
      <div className="dialog-top">
        <h2 id="dialog-title">{title}</h2>
        <button className="icon-button" onClick={onClose} aria-label="Закрыть">
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function formatTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
