import {
  createAdminRecord,
  deleteAdminRecord,
  subscribePublicCollection,
  updateAdminRecord,
} from "@lapallyra/api-client";
import type { CommemorativeDate } from "@lapallyra/contracts";
import { handleFirestoreError, OperationType } from "./firebaseService";

const COLLECTION_NAME = "datas_comemorativas";

let cachedDates: CommemorativeDate[] | null = null;
const dateSubscribers = new Set<(dates: CommemorativeDate[]) => void>();
let unsubscribeDates: (() => void) | null = null;

export const commemorativeDateService = {
  subscribe(callback: (dates: CommemorativeDate[]) => void) {
    let active = true;
    const wrappedCallback = (dates: CommemorativeDate[]) => {
      if (active) callback(dates);
    };
    dateSubscribers.add(wrappedCallback);
    if (cachedDates !== null) {
      const snapshot = cachedDates;
      queueMicrotask(() => wrappedCallback(snapshot));
    }
    if (!unsubscribeDates) {
      unsubscribeDates = subscribePublicCollection<CommemorativeDate>(
        COLLECTION_NAME,
        (items) => {
          cachedDates = items;
          dateSubscribers.forEach((cb) => {
            try {
              cb(items);
            } catch (e) {
              console.error("Error notifying commemorativeDates subscriber:", e);
            }
          });
        },
        {
          limit: 100,
          onError: (error) => handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME, false),
        }
      );
    }
    return () => {
      active = false;
      dateSubscribers.delete(wrappedCallback);
    };
  },

  async addDate(date: Omit<CommemorativeDate, "id" | "createdAt" | "updatedAt">) {
    return createAdminRecord(COLLECTION_NAME, date as Record<string, unknown>);
  },

  async updateDate(id: string, updates: Partial<CommemorativeDate>) {
    return updateAdminRecord(COLLECTION_NAME, id, updates as Record<string, unknown>);
  },

  async deleteDate(id: string) {
    return deleteAdminRecord(COLLECTION_NAME, id);
  },

  async toggleActive(id: string, active: boolean) {
    return this.updateDate(id, { active });
  },
};
