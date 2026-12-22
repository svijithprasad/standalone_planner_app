import React, { createContext, useContext } from "react";

const PlannerPortalContext = createContext<HTMLElement | null>(null);

export const PlannerPortalProvider = PlannerPortalContext.Provider;

export function usePlannerPortalContainer(): HTMLElement | undefined {
  return useContext(PlannerPortalContext) ?? undefined;
}
