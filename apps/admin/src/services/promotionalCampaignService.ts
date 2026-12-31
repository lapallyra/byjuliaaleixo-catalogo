import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  where,
  limit,
} from "./backendDataStore";
import { db } from "../lib/firebase";
import { PromotionalCampaign } from "@lapallyra/contracts";

const COLLECTION_NAME = "promotional_campaigns";

export const promotionalCampaignService = {
  subscribe: (callback: (campaigns: PromotionalCampaign[]) => void) => {
    const q = query(collection(db, COLLECTION_NAME), orderBy("priority", "asc"), limit(100));
    return onSnapshot(q, (snapshot) => {
      const campaigns = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as PromotionalCampaign[];
      callback(campaigns);
    }, (error) => {
      console.warn("Erro ao assinar campanhas promocionais:", error);
    });
  },

  subscribeActive: (callback: (campaigns: PromotionalCampaign[]) => void) => {
    const q = query(collection(db, COLLECTION_NAME), where("active", "==", true), orderBy("priority", "asc"), limit(100));
    return onSnapshot(q, (snapshot) => {
      const now = new Date();
      const campaigns = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as PromotionalCampaign[];
      
      const activeCampaigns = campaigns.filter(campaign => {
        if (campaign.startDate && new Date(campaign.startDate) > now) return false;
        if (campaign.endDate && new Date(campaign.endDate) < now) return false;
        return true;
      });
      callback(activeCampaigns);
    }, (error) => {
      console.warn("Erro ao assinar campanhas promocionais ativas:", error);
    });
  },

  getAll: async (): Promise<PromotionalCampaign[]> => {
    try {
      const q = query(collection(db, COLLECTION_NAME), orderBy("priority", "asc"), limit(100));
      const snapshot = await getDocs(q);
      return snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as PromotionalCampaign[];
    } catch (error) {
      console.warn("Firestore quota or read error in promotionalCampaignService.getAll:", error);
      return [];
    }
  },

  getBySlug: async (slug: string): Promise<PromotionalCampaign | null> => {
    try {
      const q = query(collection(db, COLLECTION_NAME), where("slug", "==", slug));
      const snapshot = await getDocs(q);
      if (snapshot.empty) return null;
      return {
        id: snapshot.docs[0].id,
        ...snapshot.docs[0].data(),
      } as PromotionalCampaign;
    } catch (error) {
      console.warn("Firestore quota or read error in promotionalCampaignService.getBySlug:", error);
      return null;
    }
  },

  create: async (data: Omit<PromotionalCampaign, "id" | "createdAt" | "updatedAt">): Promise<string> => {
    const docRef = doc(collection(db, COLLECTION_NAME));
    const now = serverTimestamp();
    const payload = {
      ...data,
      id: docRef.id,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(docRef, payload);
    return docRef.id;
  },

  update: async (id: string, data: Partial<PromotionalCampaign>): Promise<void> => {
    const docRef = doc(db, COLLECTION_NAME, id);
    const payload = {
      ...data,
      updatedAt: serverTimestamp(),
    };
    await updateDoc(docRef, payload);
  },

  delete: async (id: string): Promise<void> => {
    const docRef = doc(db, COLLECTION_NAME, id);
    await deleteDoc(docRef);
  },
};
