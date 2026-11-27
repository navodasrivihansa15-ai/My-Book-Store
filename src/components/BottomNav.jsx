import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Home, Compass, ShoppingCart, User } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { motion, AnimatePresence } from 'framer-motion';

export default function BottomNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { cart } = useCart();
  const cartItemCount = cart.reduce((total, item) => total + item.quantity, 0);

  const isActive = (path) => location.pathname === path;



  return (
    <div className="fixed bottom-0 left-0 w-full z-[50] bg-white/95 backdrop-blur-xl border-t border-slate-200/90 flex justify-around items-center h-16 md:hidden shadow-[0_-4px_20px_rgba(10,25,49,0.08)]">
      <Link to="/" className={`flex flex-col items-center justify-center w-full h-full transition-colors ${isActive('/') ? 'text-theme-deep' : 'text-slate-500 hover:text-slate-700'}`}>
        <Home size={22} className={isActive('/') ? 'fill-theme-deep/20 text-theme-deep' : ''} />
        <span className={`text-[10px] mt-1 ${isActive('/') ? 'font-bold' : 'font-medium'}`}>Home</span>
      </Link>
      
      <Link to="/explore" className={`flex flex-col items-center justify-center w-full h-full transition-colors ${isActive('/explore') ? 'text-theme-deep' : 'text-slate-500 hover:text-slate-700'}`}>
        <Compass size={22} className={isActive('/explore') ? 'text-theme-deep fill-theme-deep/20' : ''} />
        <span className={`text-[10px] mt-1 ${isActive('/explore') ? 'font-bold' : 'font-medium'}`}>Explore</span>
      </Link>
      
      <Link to="/cart" className={`flex flex-col items-center justify-center w-full h-full relative transition-colors ${isActive('/cart') ? 'text-theme-deep' : 'text-slate-500 hover:text-slate-700'}`}>
        <div className="relative">
          <ShoppingCart size={22} className={isActive('/cart') ? 'fill-theme-deep/20 text-theme-deep' : ''} />
          <AnimatePresence>
            {cartItemCount > 0 && (
              <motion.span 
                initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
                className="absolute -top-1.5 -right-2 bg-theme-deep text-white text-[10px] font-bold h-4 w-4 rounded-full flex items-center justify-center shadow-sm border border-white"
              >
                {cartItemCount}
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <span className={`text-[10px] mt-1 ${isActive('/cart') ? 'font-bold' : 'font-medium'}`}>Cart</span>
      </Link>
      
      <Link to="/account" className={`flex flex-col items-center justify-center w-full h-full transition-colors ${isActive('/account') ? 'text-theme-deep' : 'text-slate-500 hover:text-slate-700'}`}>
        <User size={22} className={isActive('/account') ? 'fill-theme-deep/20 text-theme-deep' : ''} />
        <span className={`text-[10px] mt-1 ${isActive('/account') ? 'font-bold' : 'font-medium'}`}>Profile</span>
      </Link>
    </div>
  );
}
