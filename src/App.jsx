import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import SmartRouter from './components/SmartRouter';
import { AnimatePresence } from 'framer-motion';
import Navbar from './components/Navbar';
import SubNavbar from './components/SubNavbar';
import BottomNav from './components/BottomNav';
import ScrollToTop from './components/ScrollToTop';
import Home from './pages/Home';
import AllBooks from './pages/AllBooks';
import Publishers from './pages/Publishers';
import Authors from './pages/Authors';
import Offers from './pages/Offers';
import Cart from './pages/Cart';
import Checkout from './pages/Checkout';
import MyAccount from './pages/MyAccount';
import Login from './pages/Login';
import AdminDashboard from './pages/AdminDashboard';
import BookDetails from './pages/BookDetails';
import ProfilePage from './pages/ProfilePage';
import MobileExplore from './pages/MobileExplore';
import POS from './pages/POS';
import Scanner from './pages/Scanner';
import AdminUsers from './pages/AdminUsers';
import RequestBook from './pages/RequestBook';
import PublicVoicemail from './pages/PublicVoicemail';
import AdminRoute from './components/AdminRoute';
import GlobalBuyNowModal from './components/GlobalBuyNowModal';
import StaffActivityVault from './components/StaffActivityVault';
import WebHotlineWidget from './components/WebHotlineWidget';
import { useAuth } from './context/AuthContext';
import { initGlobalSessionLifecycle } from './utils/staffActivityTracker';

function StaffActivityVaultRoute() {
  const { user, userRole, userFullName } = useAuth();
  return <StaffActivityVault currentUser={{ ...user, role: userRole, full_name: userFullName }} />;
}

function PrivateRoute({ children }) {
  const { user, loading } = useAuth();
  
  if (loading) return null; // Handled by AuthContext global loading state
  
  return user ? children : <Navigate to="/login" replace />;
}

function AnimatedRoutes() {
  const location = useLocation();
  
  return (
    <AnimatePresence mode="wait">
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<Home />} />
        <Route path="/books" element={<AllBooks />} />
        <Route path="/publishers" element={<Publishers />} />
        <Route path="/authors" element={<Authors />} />
        <Route path="/offers" element={<Offers />} />
        <Route path="/cart" element={<Cart />} />
        <Route path="/checkout" element={<PrivateRoute><Checkout /></PrivateRoute>} />
        <Route path="/account" element={<PrivateRoute><MyAccount /></PrivateRoute>} />
        <Route path="/login" element={<Login />} />
        <Route path="/book/:id" element={<BookDetails />} />
        <Route path="/author/:name" element={<ProfilePage type="author" />} />
        <Route path="/translator/:name" element={<ProfilePage type="translator" />} />
        <Route path="/publishers/:name" element={<ProfilePage type="publisher" />} />
        <Route path="/admin" element={<AdminRoute allowedRoles={['OWNER', 'ADMIN']}><AdminDashboard /></AdminRoute>} />
        <Route path="/admin/pos" element={<AdminRoute allowedRoles={['OWNER', 'ADMIN', 'STAFF']}><POS /></AdminRoute>} />
        <Route path="/admin/scanner" element={<Scanner />} />
        <Route path="/scanner" element={<Navigate to="/admin/scanner" replace />} />
        <Route path="/admin/users" element={<AdminRoute allowedRoles={['OWNER', 'ADMIN']}><AdminUsers /></AdminRoute>} />
        <Route path="/admin/vault" element={<AdminRoute allowedRoles={['OWNER']}><StaffActivityVaultRoute /></AdminRoute>} />
        <Route path="/explore" element={<MobileExplore />} />
        <Route path="/request-book" element={<RequestBook />} />
        <Route path="/voicemail" element={<PublicVoicemail />} />
      </Routes>
    </AnimatePresence>
  );
}

function AppLayout() {
  const location = useLocation();
  const isAdminStandalone = location.pathname.startsWith('/admin/pos') || location.pathname.startsWith('/admin/scanner') || location.pathname.startsWith('/admin/users') || location.pathname.startsWith('/admin/vault');

  if (isAdminStandalone) {
    return <AnimatedRoutes />;
  }

  return (
    <div className="relative min-h-screen flex flex-col w-full">
      <div className="absolute top-0 left-0 w-full h-48 bg-gradient-to-b from-slate-900 via-slate-800 to-transparent -z-10 pointer-events-none"></div>
      <Navbar />
      <SubNavbar />
      <main className="flex-grow pt-24 md:pt-36 pb-20 md:pb-12 px-2 md:px-4 w-[96%] max-w-[1440px] mx-auto relative z-0">
        <AnimatedRoutes />
      </main>
      <BottomNav />
    </div>
  );
}

function App() {
  const { user, userRole, userFullName } = useAuth();
  const currentUser = user ? { ...user, role: userRole, full_name: userFullName } : null;

  useEffect(() => {
    const cleanup = initGlobalSessionLifecycle(currentUser);
    return () => {
      if (typeof cleanup === 'function') cleanup();
    };
  }, [currentUser]);

  return (
    <SmartRouter>
      <ScrollToTop />
      <AppLayout />
      <WebHotlineWidget currentUser={currentUser} />
      <GlobalBuyNowModal />
    </SmartRouter>
  );
}

export default App;
