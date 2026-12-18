import React, { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

/** Controls are rendered in the left sidebar without duplicating module state.
 * Outside the workspace the content renders in place for standalone use.
 */
export const ModuleControlsContext = createContext<HTMLElement | null | undefined>(undefined);

export function ModuleControls({ children }: { children: React.ReactNode }) {
  const host = useContext(ModuleControlsContext);
  if (host === undefined) return <>{children}</>;
  return host ? createPortal(<div className="module-control-group space-y-3">{children}</div>, host) : null;
}
