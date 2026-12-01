import { useEffect, useState } from "react";
import { FeedingButtons } from "./TodayFeeding.tsx";

export function QuickCare() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button className="btn primary footer-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">Quick Care</button>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Quick Care" onClick={(e) => e.stopPropagation()}>
            <h2>Quick Care</h2>
            <FeedingButtons via="quick_care_modal" />
            <div style={{ marginTop: 16, textAlign: "right" }}>
              <button className="btn secondary" onClick={() => setOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
