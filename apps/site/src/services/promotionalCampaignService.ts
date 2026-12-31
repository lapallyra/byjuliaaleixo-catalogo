import {
  createAdminRecord,
  deleteAdminRecord,
  fetchPublicCollection,
  subscribePublicCollection,
  updateAdminRecord,
} from "@lapallyra/api-client";
import type { PromotionalCampaign } from "@lapallyra/contracts";

const COLLECTION_NAME = "promotional_campaigns";

export const promotionalCampaignService = {
  subscribe: (callback: (campaigns: PromotionalCampaign[]) => void) => {
    return subscribePublicCollection<PromotionalCampaign>(
      COLLECTION_NAME,
      (campaigns) => callback(campaigns),
      {
        orderBy: "priority",
        orderDir: "asc",
        limit: 100,
        onError: (error) => console.warn("Erro ao assinar campanhas promocionais:", error),
      }
    );
  },

  subscribeActive: (callback: (campaigns: PromotionalCampaign[]) => void) => {
    return subscribePublicCollection<PromotionalCampaign>(
      COLLECTION_NAME,
      (campaigns) => {
        const now = new Date();
        const activeCampaigns = campaigns.filter((campaign) => {
          if (campaign.active === false) return false;
          if (campaign.startDate && new Date(campaign.startDate) > now) return false;
          if (campaign.endDate && new Date(campaign.endDate) < now) return false;
          return true;
        });
        callback(activeCampaigns);
      },
      {
        filters: [{ field: "active", op: "==", value: true }],
        orderBy: "priority",
        orderDir: "asc",
        limit: 100,
        onError: (error) => console.warn("Erro ao assinar campanhas promocionais ativas:", error),
      }
    );
  },

  getAll: async (): Promise<PromotionalCampaign[]> => {
    try {
      return await fetchPublicCollection<PromotionalCampaign>(COLLECTION_NAME, {
        orderBy: "priority",
        orderDir: "asc",
        limit: 100,
      });
    } catch (error) {
      console.warn("Read error in promotionalCampaignService.getAll:", error);
      return [];
    }
  },

  getBySlug: async (slug: string): Promise<PromotionalCampaign | null> => {
    try {
      const items = await fetchPublicCollection<PromotionalCampaign>(COLLECTION_NAME, {
        filters: [{ field: "slug", op: "==", value: slug }],
        limit: 1,
      });
      return items[0] ?? null;
    } catch (error) {
      console.warn("Read error in promotionalCampaignService.getBySlug:", error);
      return null;
    }
  },

  create: async (
    data: Omit<PromotionalCampaign, "id" | "createdAt" | "updatedAt">
  ): Promise<string> => {
    const res = await createAdminRecord(COLLECTION_NAME, data as Record<string, unknown>);
    return res.id;
  },

  update: async (id: string, data: Partial<PromotionalCampaign>): Promise<void> => {
    await updateAdminRecord(COLLECTION_NAME, id, data as Record<string, unknown>);
  },

  delete: async (id: string): Promise<void> => {
    await deleteAdminRecord(COLLECTION_NAME, id);
  },
};
