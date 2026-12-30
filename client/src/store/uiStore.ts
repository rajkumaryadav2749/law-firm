import { create } from 'zustand';

/**
 * Ephemeral UI-only state store (Zustand).
 *
 * Strictly limited to layout & DEMO 1 panel-preview navigation state.
 * NEVER store firmId, JWTs, RBAC permissions, or authoritative server data here.
 */
export type PanelId = 'super-admin' | 'firm-admin' | 'user' | 'staff';

export interface UiState {
  activePanel: PanelId;
  sidebarCollapsed: boolean;
  mobileDrawerOpen: boolean;
  activeNavKey: string;
  setActivePanel: (panel: PanelId) => void;
  toggleSidebar: () => void;
  setMobileDrawerOpen: (open: boolean) => void;
  setActiveNavKey: (key: string) => void;
  resetUiState: () => void;
}

const INITIAL_STATE = {
  activePanel: 'firm-admin' as PanelId,
  sidebarCollapsed: false,
  mobileDrawerOpen: false,
  activeNavKey: 'dashboard',
};

export const useUiStore = create<UiState>((set) => ({
  ...INITIAL_STATE,
  setActivePanel: (panel) =>
    set({
      activePanel: panel,
      activeNavKey: 'dashboard',
      mobileDrawerOpen: false,
    }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setMobileDrawerOpen: (open) => set({ mobileDrawerOpen: open }),
  setActiveNavKey: (key) => set({ activeNavKey: key, mobileDrawerOpen: false }),
  resetUiState: () => set(INITIAL_STATE),
}));
