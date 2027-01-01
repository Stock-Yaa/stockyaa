"use client";

import { useSyncExternalStore } from "react";
import { usePharmacy } from "@/components/pharmacy-context";

/*
 * The products ticked on the Products page. Kept outside the page so that the
 * ticks stay while moving through its pages and filters, and on to the shelf
 * tags page; a reload clears them. Belongs to one pharmacy: after signing in
 * to another one the selection is empty.
 */

const NONE: ReadonlySet<string> = new Set();
let current: { pharmacyId: string; ids: ReadonlySet<string> } = { pharmacyId: "", ids: NONE };
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(pharmacyId: string, ids: ReadonlySet<string>) {
  current = { pharmacyId, ids };
  listeners.forEach((listener) => listener());
}

/** The ticked product ids, and how to tick, untick and clear them. */
export function useTickedProducts() {
  const { id: pharmacyId } = usePharmacy();
  const ticked = useSyncExternalStore(
    subscribe,
    () => (current.pharmacyId === pharmacyId ? current.ids : NONE),
    () => NONE,
  );
  return {
    ticked,
    tick(productIds: string[], on: boolean) {
      const ids = new Set(current.pharmacyId === pharmacyId ? current.ids : NONE);
      for (const id of productIds) {
        if (on) ids.add(id);
        else ids.delete(id);
      }
      update(pharmacyId, ids);
    },
    clear: () => update(pharmacyId, NONE),
  };
}
