import { create } from 'zustand';

interface CursorStore {
  cursorCoords: { lat: number; lon: number } | null;
  setCursorCoords: (coords: { lat: number; lon: number } | null) => void;
}

export const useCursorStore = create<CursorStore>((set) => ({
  cursorCoords: null,
  setCursorCoords: (cursorCoords) => set({ cursorCoords }),
}));
