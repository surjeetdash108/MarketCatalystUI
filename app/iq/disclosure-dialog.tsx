"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LEGAL_ENTITY } from "../auth/legal/legal-entity";

/**
 * The "Disclosure" link in the app footer and the pop-up it opens. The footer
 * used to print this text in full on every screen; now it is one click away.
 */
export function DisclosureLink() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  return (
    <>
      <button ref={triggerRef} type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Disclosure
      </button>
      {open && (
        <DisclosureDialog
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </>
  );
}

function DisclosureDialog({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Focus once, on open.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const dialog = (
    <div className="dsc-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dsc-dlg" role="dialog" aria-modal="true" aria-labelledby="dsc-title">
        <div className="dsc-head">
          <h2 id="dsc-title">Disclosure</h2>
          <button ref={closeRef} type="button" className="dsc-x" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="dsc-body">
          <p>
            {LEGAL_ENTITY} is not a registered investment advisor and does not manage client assets.
            Information and tools on this platform are for informational and educational purposes only
            and do not constitute investment advice.
          </p>
          <p>
            MarketCatalyst is a data provider, not a stock-picks or alert service. Trading stocks and
            options carries risk — consult your own financial advisor.
          </p>
        </div>
      </div>
    </div>
  );

  // Into the app root so its theme variables apply; inline only if it is somehow absent.
  const root = typeof document !== "undefined" ? document.querySelector(".iq-root") : null;
  return root ? createPortal(dialog, root) : dialog;
}
