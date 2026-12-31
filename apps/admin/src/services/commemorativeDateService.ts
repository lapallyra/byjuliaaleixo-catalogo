import { 
  collection, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  onSnapshot, 
  query, 
  where, 
  serverTimestamp, 
  getDocs,
  setDoc,
  limit
} from './backendDataStore';
import { db } from '../lib/firebase';
import { CommemorativeDate } from '@lapallyra/contracts';
import { handleFirestoreError, OperationType } from './firebaseService';

const COLLECTION_NAME = 'datas_comemorativas';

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
      const q = query(collection(db, COLLECTION_NAME), limit(100));
      unsubscribeDates = onSnapshot(
        q,
        (snapshot) => {
          cachedDates = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as CommemorativeDate));
          dateSubscribers.forEach((cb) => {
            try {
              cb(cachedDates!);
            } catch (e) {
              console.error('Error notifying commemorativeDates subscriber:', e);
            }
          });
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME, false);
        }
      );
    }
    return () => {
      active = false;
      dateSubscribers.delete(wrappedCallback);
    };
  },

  async addDate(date: Omit<CommemorativeDate, 'id' | 'createdAt' | 'updatedAt'>) {
    return addDoc(collection(db, COLLECTION_NAME), {
      ...date,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  },

  async updateDate(id: string, updates: Partial<CommemorativeDate>) {
    const docRef = doc(db, COLLECTION_NAME, id);
    return updateDoc(docRef, {
      ...updates,
      updatedAt: serverTimestamp()
    });
  },

  async deleteDate(id: string) {
    const docRef = doc(db, COLLECTION_NAME, id);
    return deleteDoc(docRef);
  },

  async toggleActive(id: string, active: boolean) {
    return this.updateDate(id, { active });
  },
};
