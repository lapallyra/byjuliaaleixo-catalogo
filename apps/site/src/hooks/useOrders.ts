import { buildApiUrl } from "@lapallyra/api-client";
import { useState, useEffect } from 'react';
import { auth } from '../lib/firebase';
import { Order } from '@lapallyra/contracts';
import { useAuth } from '../components/AuthProvider';

export const useOrders = () => {
  const { user, loading: authLoading } = useAuth();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !auth.currentUser || user.isAnonymous) {
      setOrders([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const loadCustomerOrders = async () => {
      setLoading(true);
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) {
          if (!cancelled) {
            setOrders([]);
            setLoading(false);
          }
          return;
        }
        const res = await fetch(buildApiUrl('/api/customer/orders'), {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          cache: 'no-store',
        });
        const payload = await res.json().catch(() => null);
        if (!cancelled) {
          if (res.ok && payload?.success && Array.isArray(payload.orders)) {
            setOrders(payload.orders as Order[]);
          } else {
            setOrders([]);
          }
        }
      } catch {
        if (!cancelled) {
          setOrders([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadCustomerOrders();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  return { orders, loading: authLoading || loading };
};

