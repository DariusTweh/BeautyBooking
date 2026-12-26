"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { Preloader } from "./Preloader";

/** `ready` flips to true once the preloader has finished (or immediately on repeat visits). */
const ReadyContext = createContext(true);
export const useReady = () => useContext(ReadyContext);

export function MotionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const done = useCallback(() => setReady(true), []);
  return (
    <ReadyContext.Provider value={ready}>
      <Preloader onDone={done} />
      {children}
    </ReadyContext.Provider>
  );
}
