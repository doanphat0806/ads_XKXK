import React, { Suspense } from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { AppProvider, useAppContext } from './contexts/AppContext';
import AuthScreen from './components/AuthScreen';

const ModalContainer = React.lazy(() => import('./components/ModalContainer'));
const Sidebar = React.lazy(() => import('./components/Sidebar'));
const Topbar = React.lazy(() => import('./components/Topbar'));
const ToastLayer = React.lazy(() => import('./components/ToastLayer'));
const Campaigns = React.lazy(() => import('./pages/Campaigns'));
const CloneCampaigns = React.lazy(() => import('./pages/CloneCampaigns'));
const CreaterPage = React.lazy(() => import('./pages/CreaterPage'));
const Dashboard = React.lazy(() => import('./pages/Dashboard'));
const DataPurchaseOrders = React.lazy(() => import('./pages/DataPurchaseOrders'));
const DealStopOrders = React.lazy(() => import('./pages/DealStopOrders'));
const FacebookAiChatWidget = React.lazy(() => import('./components/FacebookAiChatWidget'));
const FacebookAiInsights = React.lazy(() => import('./pages/FacebookAiInsights'));
const GoogleSheets = React.lazy(() => import('./pages/GoogleSheets'));
const Inventory = React.lazy(() => import('./pages/Inventory'));
const InventorySummary = React.lazy(() => import('./pages/InventorySummary'));
const ListingPerformance = React.lazy(() => import('./pages/ListingPerformance'));
const Logs = React.lazy(() => import('./pages/Logs'));
const SaleStats = React.lazy(() => import('./pages/SaleStats'));
const OderDashboard = React.lazy(() => import('./pages/OderDashboard'));
const Orders = React.lazy(() => import('./pages/Orders'));
const CreateCampaign = React.lazy(() => import('./pages/Pages'));
const PurchaseOrders = React.lazy(() => import('./pages/PurchaseOrders'));
const ReturnSummary = React.lazy(() => import('./pages/ReturnSummary'));
const ShopeeSocial = React.lazy(() => import('./pages/ShopeeSocial'));
const UserManagement = React.lazy(() => import('./pages/UserManagement'));

function RouteLoading() {
  return (
    <div className="empty">
      <span className="spin">...</span>
      <p>Dang tai...</p>
    </div>
  );
}

function ShellLoading() {
  return <div className="empty"><span className="spin">...</span></div>;
}

function AppContent() {
  const { isAuthenticated, provider, currentUser, modalState } = useAppContext();
  const isOder = provider === 'oder';
  const isKho = provider === 'kho';
  const isFacebook = provider === 'facebook';
  const isAdmin = currentUser?.username === 'admin';
  // Tinh nang tat theo he thong (server DISABLED_FEATURES); thieu co = bat
  const hasPurchaseOrders = currentUser?.features?.purchaseOrders !== false;
  const hasInventory = currentUser?.features?.inventory !== false;
  const hasSaleListing = currentUser?.features?.saleListing !== false;
  const location = useLocation();

  React.useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  const getPageTitle = () => {
    switch (location.pathname) {
      case '/':
        return 'Dashboard';
      case '/oder-dashboard':
        return 'Dashboard Đơn Hàng';
      case '/return-summary':
        return 'Tổng hoàn';
      case '/user-management':
        return isAdmin ? 'Quản lý tài khoản' : 'Dashboard';
      case '/accounts':
        return 'Tài khoản';
      case '/campaigns':
        return 'Chiến dịch';
      case '/clone-campaigns':
        return 'Nhân Camp';
      case '/orders':
        return 'Đơn hàng';
      case '/purchase-orders':
        return 'Đặt Hàng';
      case '/deal-stop-orders':
        return 'Đóng Deal Dừng Order';
      case '/data-purchase-orders':
        return 'DATA ĐẶT HÀNG';
      case '/sale-stats':
        return 'Hiệu quả Sale';
      case '/listing-performance':
        return 'Hiệu quả Listing';
      case '/logs':
        return 'Nhật ký';
      case '/inventory':
        return 'Kho';
      case '/inventory-summary':
        return 'Thống kê kho';
      case '/shopee-social':
        return 'Social Affiliate';
      case '/google-sheets':
        return 'Google Sheets';
      case '/creater-page':
        return 'Đăng bài';
      case '/create-campaign':
        return 'Page';
      case '/ai-insights':
        return 'AI Insights';
      default:
        return 'Dashboard';
    }
  };

  if (!isAuthenticated) {
    return <AuthScreen />;
  }

  return (
    <div className="app-shell">
      <Suspense fallback={<ShellLoading />}>
        <Sidebar />
      </Suspense>
      <div className="main">
        <Suspense fallback={<ShellLoading />}>
          <Topbar title={getPageTitle()} />
        </Suspense>
        <div className="content">
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              {isOder ? (
                <>
                  <Route path="/oder-dashboard" element={<OderDashboard />} />
                  <Route path="/purchase-orders" element={<PurchaseOrders />} />
                  <Route path="/deal-stop-orders" element={<DealStopOrders />} />
                  <Route path="/data-purchase-orders" element={<DataPurchaseOrders />} />
                  <Route path="/listing-performance" element={<ListingPerformance />} />
                  <Route path="/sale-stats" element={<SaleStats />} />
                  <Route path="/return-summary" element={<Navigate to="/oder-dashboard" replace />} />
                  <Route path="*" element={<Navigate to="/oder-dashboard" replace />} />
                </>
              ) : isKho ? (
                <>
                  <Route path="/purchase-orders" element={<PurchaseOrders />} />
                  <Route path="/deal-stop-orders" element={<DealStopOrders />} />
                  <Route path="/data-purchase-orders" element={<DataPurchaseOrders />} />
                  <Route path="/oder-dashboard" element={<OderDashboard />} />
                  <Route path="/listing-performance" element={<ListingPerformance />} />
                  <Route path="/sale-stats" element={<SaleStats />} />
                  <Route path="/return-summary" element={<Navigate to="/inventory" replace />} />
                  <Route path="/inventory" element={<Inventory />} />
                  <Route path="/inventory-summary" element={<InventorySummary />} />
                  <Route path="/google-sheets" element={<GoogleSheets />} />
                  <Route path="*" element={<Navigate to="/inventory" replace />} />
                </>
              ) : (
                <>
                  <Route path="/" element={<Dashboard />} />
                  {hasPurchaseOrders && <Route path="/oder-dashboard" element={<OderDashboard />} />}
                  {hasSaleListing && <Route path="/listing-performance" element={<ListingPerformance />} />}
                  {hasSaleListing && <Route path="/sale-stats" element={<SaleStats />} />}
                  <Route path="/return-summary" element={isFacebook ? <ReturnSummary /> : <Navigate to="/" replace />} />
                  <Route path="/accounts" element={<Navigate to="/campaigns?tab=accounts" replace />} />
                  <Route path="/campaigns" element={<Campaigns />} />
                  <Route path="/clone-campaigns" element={<CloneCampaigns />} />
                  <Route path="/ai-insights" element={isFacebook ? <FacebookAiInsights /> : <Navigate to="/" replace />} />
                  <Route path="/orders" element={<Orders />} />
                  {hasPurchaseOrders && <Route path="/purchase-orders" element={<PurchaseOrders />} />}
                  <Route path="/deal-stop-orders" element={<DealStopOrders />} />
                  {hasPurchaseOrders && <Route path="/data-purchase-orders" element={<DataPurchaseOrders />} />}
                  {hasInventory && <Route path="/inventory" element={<Inventory />} />}
                  {hasInventory && <Route path="/inventory-summary" element={<InventorySummary />} />}
                  <Route path="/shopee-social" element={<ShopeeSocial />} />
                  <Route path="/google-sheets" element={<GoogleSheets />} />
                  <Route path="/creater-page" element={<CreaterPage />} />
                  <Route path="/logs" element={<Logs />} />
                  <Route path="/create-campaign" element={<CreateCampaign />} />
                  <Route path="/user-management" element={isAdmin ? <UserManagement /> : <Navigate to="/" replace />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </>
              )}
            </Routes>
          </Suspense>
        </div>
      </div>
      {modalState.type && (
        <Suspense fallback={null}>
          <ModalContainer />
        </Suspense>
      )}
      {isFacebook && (
        <Suspense fallback={null}>
          <FacebookAiChatWidget />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Router>
        <AppContent />
      </Router>
      <Suspense fallback={null}>
        <ToastLayer />
      </Suspense>
    </AppProvider>
  );
}
