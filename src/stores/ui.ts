import { create } from "zustand";

/** Transient UI state shared between header, catalog menu, mini-cart and the mobile tab bar. */
interface UiState {
  catalogOpen: boolean;
  openCatalog: () => void;
  closeCatalog: () => void;
  toggleCatalog: () => void;
  miniCartOpen: boolean;
  /** The control that opened the mini-cart; focus returns to it when the drawer closes. */
  miniCartTrigger: HTMLElement | null;
  openMiniCart: (trigger?: HTMLElement | null) => void;
  closeMiniCart: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  catalogOpen: false,
  openCatalog: () => set({ catalogOpen: true }),
  closeCatalog: () => set({ catalogOpen: false }),
  toggleCatalog: () => set((state) => ({ catalogOpen: !state.catalogOpen })),
  miniCartOpen: false,
  miniCartTrigger: null,
  openMiniCart: (trigger = null) => set({ miniCartOpen: true, miniCartTrigger: trigger, catalogOpen: false }),
  closeMiniCart: () => set({ miniCartOpen: false }),
}));
