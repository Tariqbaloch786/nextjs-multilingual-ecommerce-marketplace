import { create } from "zustand";
import { CITY_COOKIE, CITY_COOKIE_MAX_AGE, DEFAULT_CITY, isCityKey, type CityKey } from "@/config/cities";

/**
 * Delivery city, persisted in the DELIVERY_CITY cookie (read after mount so
 * server and client render the same default first) and the shared open state
 * of the city modal (opened from the header and from product delivery boxes).
 */
interface CityState {
  city: CityKey;
  hydrated: boolean;
  modalOpen: boolean;
  hydrate: () => void;
  setCity: (city: CityKey) => void;
  openModal: () => void;
  closeModal: () => void;
}

function readCityCookie(): CityKey {
  const match = document.cookie.match(new RegExp(`(?:^|; )${CITY_COOKIE}=([^;]*)`));
  const value = match ? decodeURIComponent(match[1]) : "";
  return isCityKey(value) ? value : DEFAULT_CITY;
}

export const useCityStore = create<CityState>()((set) => ({
  city: DEFAULT_CITY,
  hydrated: false,
  modalOpen: false,
  hydrate: () => set({ city: readCityCookie(), hydrated: true }),
  setCity: (city) => {
    document.cookie = `${CITY_COOKIE}=${encodeURIComponent(city)}; path=/; max-age=${CITY_COOKIE_MAX_AGE}; samesite=lax`;
    set({ city });
  },
  openModal: () => set({ modalOpen: true }),
  closeModal: () => set({ modalOpen: false }),
}));
