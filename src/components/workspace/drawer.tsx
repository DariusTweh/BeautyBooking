"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";

export function AppointmentDrawer({ children }: { children: ReactNode }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    router.back();
  }

  return <dialog ref={dialog} className="ws-drawer" aria-label="Appointment details" onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <div className="ws-drawer-header"><button className="button secondary" onClick={close}>Close appointment</button></div>
    <div className="stack ws-drawer-content">{children}</div>
  </dialog>;
}
