import { NavLink } from 'react-router-dom';

export default function SubNavbar() {
  const navItems = [
    { name: 'Home', path: '/' },
    { name: 'All Books', path: '/books' },
    { name: 'Publishers', path: '/publishers' },
    { name: 'Authors', path: '/authors' },
    { name: 'Offers', path: '/offers' },
    { name: 'Request Book', path: '/request-book' },
  ];

  return (
    <div className="hidden md:block fixed w-full z-40 top-20 bg-slate-900/90 backdrop-blur-xl border-b border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.12)] text-slate-100">
      <div className="w-[96%] max-w-[1440px] mx-auto px-2 md:px-4">
        <ul className="flex items-center gap-8 overflow-x-auto custom-scrollbar">
          {navItems.map((item) => (
            <li key={item.name}>
              <NavLink
                to={item.path}
                className={({ isActive }) => 
                  `block py-3 text-sm tracking-wide whitespace-nowrap transition-colors relative ${
                    isActive 
                      ? 'text-white font-bold' 
                      : 'text-slate-300/80 font-medium hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {item.name}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 w-full h-0.5 bg-theme-light shadow-[0_0_8px_rgba(179,207,229,0.8)]" />
                    )}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
