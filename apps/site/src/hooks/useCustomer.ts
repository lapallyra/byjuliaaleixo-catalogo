import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../components/AuthProvider';
import { getMyCustomerProfiles } from '../services/firebaseService';
import { Customer } from '@lapallyra/contracts';

export const useCustomer = () => {
  const { user, loading: authLoading } = useAuth();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);

  const loadProfiles = useCallback(async () => {
    if (!user || user.isAnonymous) {
      setCustomers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await getMyCustomerProfiles();
      setCustomers(list);
    } catch {
      setCustomers([]);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    void loadProfiles();
  }, [authLoading, loadProfiles]);

  useEffect(() => {
    const handler = () => {
      void loadProfiles();
    };
    window.addEventListener('customer-profile-updated', handler);
    return () => window.removeEventListener('customer-profile-updated', handler);
  }, [loadProfiles]);

  return {
    customer: customers[0] || null,
    customers,
    loading: authLoading || loading,
    refresh: loadProfiles,
  };
};
