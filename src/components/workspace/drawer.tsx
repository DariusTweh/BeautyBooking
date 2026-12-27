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

  return <dialog ref={dialog} className="fv-drawer" aria-label="Appointment details" onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <div className="fv-drawer-header"><button className="fv-action fv-action--secondary" onClick={close}>Close appointment</button></div>
    <div className="fv-workflow fv-drawer-content">{children}</div>
  </dialog>;
}
