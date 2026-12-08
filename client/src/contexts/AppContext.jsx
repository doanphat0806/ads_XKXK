import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { api, cachedApi, clearResponseCache, readResponseCache, todayString } from '../lib/api';
import { setGeminiKeyStatus } from '../lib/gemini';
import { notify } from '../lib/notify';
import { useVisibleInterval } from '../hooks/useVisibleInterval';
import { setCampaignSkuContainsMode } from '../utils/campaignSku';

const AppContext = createContext();

// Role qashop (shop do nam, POS rieng) dung giao dien QC Facebook y nhu role facebook;
// khac biet (don hang theo shop, an dat hang/kho/sale/listing) do server + currentUser.features quyet dinh.
function toAppProvider(value) {
  const role = String(value || 'facebook');
  return role === 'qashop' ? 'facebook' : role;
}

export const useAppContext = () => useContext(AppContext);

const AUTO_REFRESH_MS = 60000;
const REFRESH_ALL_BATCH_SIZE = {
  facebook: 2,
  shopee: 3
};

export const AppProvider = ({ children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(() => Boolean(localStorage.getItem('adsctrl-token')));
  const [provider, setProvider] = useState(() => toAppProvider(localStorage.getItem('adsctrl-provider')));
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('adsctrl-user') || 'null') || null;
    } catch {
      return null;
    }
  });
  // Shop do nam (qashop): camp chi can CHUA ma SP (vd "TEST CC02 13/12") la dem don.
  // Dat ngay khi render (khong doi effect) de lan render dau da dem dung.
  setCampaignSkuContainsMode(String(currentUser?.provider || '').toLowerCase() === 'qashop');
  const [appConfig, setAppConfig] = useState({});
  const [stats, setStats] = useState({});
  const [allAccounts, setAllAccounts] = useState([]);
  const [allTodayCampaigns, setAllTodayCampaigns] = useState([]);
  const [todayOrderSkuCounts, setTodayOrderSkuCounts] = useState({});
  const [loading, setLoading] = useState(false);
  const [modalState, setModalState] = useState({ type: null, data: null });
  const liveLoadInFlight = useRef(false);

  const openModal = (type, data = null) => setModalState({ type, data });
  const closeModal = () => setModalState({ type: null, data: null });

  useEffect(() => {
    if (isAuthenticated && currentUser) {
      setGeminiKeyStatus(Boolean(currentUser.hasGeminiKey));
    }
  }, [isAuthenticated, currentUser]);

  const login = async (username, password, type = 'facebook') => {
    try {
      const result = await api('POST', '/auth/login', { username, password, provider: type });
      // Cache API chi theo URL (vd /orders/sku-counts?...) -> dang nhap user khac (fb -> qashop) ma
      // khong qua Dang xuat se doc lai so don cua shop cu. Luon xoa khi dang nhap.
      sessionStorage.clear();
      clearResponseCache();
      localStorage.setItem('adsctrl-token', result.token);
      localStorage.setItem('adsctrl-provider', toAppProvider(result.user?.provider || type));
      localStorage.setItem('adsctrl-user', JSON.stringify(result.user || null));
      setGeminiKeyStatus(Boolean(result.user?.hasGeminiKey));
      setCurrentUser(result.user || null);
      setIsAuthenticated(true);
      setProvider(toAppProvider(result.user?.provider || type));
      notify.success('Dang nhap thanh cong');
      return true;
    } catch (error) {
      notify.error(error.message || 'Sai tai khoan hoac mat khau');
      return false;
    }
  };

  const logout = () => {
    localStorage.removeItem('adsctrl-token');
    localStorage.removeItem('adsctrl-auth');
    localStorage.removeItem('adsctrl-provider');
    localStorage.removeItem('adsctrl-user');
    setGeminiKeyStatus(false);
    sessionStorage.clear();
    // Xoa ca cache trong bo nho, khong chi sessionStorage - neu khong, user dang
    // nhap ngay sau do tren cung tab se doc trung du lieu cua user vua thoat.
    clearResponseCache();
    setCurrentUser(null);
    setStats({});
    setAllAccounts([]);
    setAllTodayCampaigns([]);
    setTodayOrderSkuCounts({});
    setIsAuthenticated(false);
    setProvider('facebook');
  };

  const loadConfig = useCallback(async () => {
    try {
      const config = await api('GET', '/config');
      setAppConfig(config);
    } catch (e) {
      console.warn('Failed to load config', e);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const today = todayString();
      const url = `/stats?provider=${provider}&fromDate=${today}&toDate=${today}&includeOrders=false`;
      const cached = readResponseCache(`GET:${url}`);
      if (cached) setStats(cached);
      const data = await cachedApi('GET', url);
      setStats(data);
    } catch (e) {
      if (e.status === 401) logout();
    }
  }, [provider]);

  const loadAccounts = useCallback(async () => {
    try {
      const data = await api('GET', `/accounts?provider=${provider}`);
      setAllAccounts(data);
    } catch (e) {
      if (e.status === 401) logout();
    }
  }, [provider]);

  const loadTodayCampaigns = useCallback(async () => {
    try {
      const today = todayString();
      const url = `/campaigns/today?provider=${provider}&fromDate=${today}&toDate=${today}`;
      const cached = readResponseCache(`GET:${url}`);
      if (cached) setAllTodayCampaigns(cached);
      const data = await cachedApi('GET', url, null, { timeoutMs: 5 * 60 * 1000 });
      setAllTodayCampaigns(data);
    } catch (e) {
      if (e.status === 401) logout();
    }
  }, [provider]);

  const loadTodayOrderSkuCounts = useCallback(async () => {
    try {
      const today = todayString();
      const url = `/orders/sku-counts?fromDate=${today}&toDate=${today}`;
      const cached = readResponseCache(`GET:${url}`);
      if (cached) setTodayOrderSkuCounts(cached.counts || {});
      const data = await cachedApi('GET', url);
      setTodayOrderSkuCounts(data.counts || {});
    } catch (e) {
      if (e.status === 401) logout();
    }
  }, []);

  const loadLiveData = useCallback(async (options = {}) => {
    const { includeConfig = false, showLoading = false } = options;
    if (liveLoadInFlight.current && !showLoading) return;
    liveLoadInFlight.current = true;
    if (showLoading) setLoading(true);
    try {
      await Promise.all([
        loadStats(),
        loadAccounts(),
        loadTodayCampaigns(),
        includeConfig ? loadConfig() : Promise.resolve()
      ]);
      if (provider !== 'shopee') {
        loadTodayOrderSkuCounts();
      }
    } finally {
      liveLoadInFlight.current = false;
      if (showLoading) setLoading(false);
    }
  }, [loadStats, loadAccounts, loadTodayCampaigns, loadTodayOrderSkuCounts, loadConfig, provider]);

  const loadAll = useCallback(async () => {
    await loadLiveData({ includeConfig: true, showLoading: true });
  }, [loadLiveData]);

  const refreshAll = useCallback(async (isManual = true) => {
    try {
      if (isManual) notify.info('Dang lam moi du lieu...');
      const accounts = await api('GET', `/accounts?provider=${provider}`);
      let skippedCount = 0;
      let failedCount = 0;
      const batchSize = REFRESH_ALL_BATCH_SIZE[provider] || 2;
      for (let i = 0; i < accounts.length; i += batchSize) {
        const batch = accounts.slice(i, i + batchSize);
        const results = await Promise.allSettled(batch.map(acc => api('POST', `/accounts/${acc._id}/refresh`)));
        results.forEach((result, index) => {
          const acc = batch[index];
          if (result.status === 'fulfilled') {
            if (result.value?.skipped) skippedCount += 1;
            return;
          }
          failedCount += 1;
          console.warn(`Khong the refresh tai khoan ${acc.name}:`, result.reason);
        });
      }
      await loadAll();
      if (isManual && (failedCount || skippedCount)) {
        notify.warn(`Da tai xong, bo qua ${failedCount + skippedCount} tai khoan dang loi tam thoi`);
        return;
      }
      if (isManual) notify.success('Da tai du lieu moi nhat');
    } catch (e) {
      if (isManual) notify.error('Loi lam moi: ' + e.message);
    }
  }, [loadAll, provider]);

  useEffect(() => {
    if (isAuthenticated) loadAll();
  }, [isAuthenticated, loadAll]);

  // Tab an thi dung tu lam moi (xem hooks/useVisibleInterval)
  useVisibleInterval(loadLiveData, AUTO_REFRESH_MS, isAuthenticated);

  return (
    <AppContext.Provider value={{
      provider, isAuthenticated, currentUser, login, logout,
      appConfig, setAppConfig, loadConfig,
      stats, allAccounts, allTodayCampaigns, todayOrderSkuCounts,
      loading, loadAll, refreshAll, loadAccounts, loadTodayCampaigns, loadTodayOrderSkuCounts,
      modalState, openModal, closeModal
    }}>
      {children}
    </AppContext.Provider>
  );
};
