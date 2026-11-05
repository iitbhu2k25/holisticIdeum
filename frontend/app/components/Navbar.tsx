'use client';

import Textfit from '@namhong2001/react-textfit';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import UserMenu from './UserMenu';
import { useAuth } from '../shared/auth/useAuth';

// ============================================================================
// TYPES
// ============================================================================

interface SubMenuItem {
  label: string;
  href: string;
}

interface NavItem {
  label: string;
  href?: string;
  external?: boolean;
  submenu?: SubMenuItem[];
  tooltip?: { title: string; description: string };
}

// ============================================================================
// NAV DATA
// ============================================================================

const navItems: NavItem[] = [
  { label: 'Home', href: '/homepage' },
  {
    label: 'About',
    submenu: [
      { label: 'Overview', href: '/about/overview' },
      { label: 'Vision & Mission', href: '/about/vision-mission' },
      { label: 'Core Values', href: '/about/core-values' }
    ]
  },
  {
    label: 'Nirmal Ganga ',
    submenu: [
      { label: 'River Stretches Information', href: '/nirmal-ganga/river-stretches-information' },
      { label: 'River Water Quality', href: '/nirmal-ganga/river-water-quality' },
      { label: 'Sewage Load Estimation', href: '/nirmal-ganga/sewage-load-estimation' },
      { label: 'STP Status and Sewage Gap', href: '/nirmal-ganga/stp-status-and-sewage-gap' },
      { label: 'Industrial Hotspots', href: '/nirmal-ganga/industrial-hotspots' }
    ]
  },
  {
    label: 'Aviral Ganga',
    submenu: [
      { label: 'River Discharge Assessment', href: '/aviral-ganga/river-discharge-assessment' },
      { label: 'Environmental Flow Maintenance', href: '/aviral-ganga/environmental-flow-maintenance' },
      { label: 'Water Budget Assessment', href: '/aviral-ganga/water-budget-assessment' }
    ]
  },
  {
    label: 'Arth Ganga  ',
    submenu: [
      { label: 'Water Bodies Information', href: '/arth-ganga/water-bodies-information' },
      { label: 'River-Based Economic Linkages', href: '/arth-ganga/river-based-economic-linkages' }
    ]
  },
  {
    label: 'Jan Ganga',
    submenu: [
      { label: 'Social Attachment and Impact', href: '/jan-ganga/social-attachment-and-impact' },
      { label: 'Community-Centric River Issues', href: '/jan-ganga/community-centric-river-issues' }
    ]
  },
  {
    label: 'Gyan Ganga ',
    submenu: [
      { label: 'River Vulnerability and Interventions', href: '/gyan-ganga/river-vulnerability-and-interventions' },
      { label: 'Nature-Based and Decentralized Solutions', href: '/gyan-ganga/nature-based-and-decentralized-solutions' },
      { label: 'Ongoing Government Schemes', href: '/gyan-ganga/ongoing-government-schemes' }
    ]
  },
  {
    label: 'Jeevant Ganga',
    submenu: [
      { label: 'Biodiversity and Ecological Indicators', href: '/jeevant-ganga/biodiversity-ecological-indicators' },
      { label: 'Habitat Fragmentation and Invasive Species', href: '/jeevant-ganga/habitat-fragmentation-invasive-species' },
      { label: 'Wetland Priorities and Riparian Buffers', href: '/jeevant-ganga/wetland-priorities-riparian-buffers' }
    ]
  },
  { label: 'Holistic Module', href: '/holistic' },
  {
    label: 'Database',
    href: '/database',
    tooltip: {
      title: 'Database',
      description: 'Every dataset in one place: uploaded files and the layers already on the map server. View them on a map, clip to zones or a drawn area, download in other formats and export the map as PDF.'
    }
  },

  {
    label: 'Dashboard',
    href: '/dashboard',
    tooltip: {
      title: 'Varuna & Assi Comprehensive River Monitoring Dashboard',
      description:
        'A single view of the Varuna and Assi rivers: water quality, discharge, sewage load, STP status and ecological indicators, brought together for monitoring and decision-making.'
    }
  },
  { label: 'Contact us', href: '/contact' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ResponsiveNavbar() {
  const pathname = usePathname();

  const [menuOpen, setMenuOpen] = useState(false);
  const [isClient, setIsClient] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  useEffect(() => setIsClient(true), []);

  // The data uploader (superuser) only has the upload page and the Database viewer.
  const { user } = useAuth();
  const visibleNavItems = user?.role === 'superuser'
    ? [{ label: 'Data upload', href: '/admin/datasets' }, ...navItems.filter((i) => i.href === '/database')]
    : navItems;

  useEffect(() => {
    const handleClickOutside = () => setOpenDropdown(null);
    if (openDropdown) {
      document.addEventListener('click', handleClickOutside);
      return () => document.removeEventListener('click', handleClickOutside);
    }
  }, [openDropdown]);

  // Updated Active Color for Light Theme (Burnt Orange)
  const isActiveLink = (href?: string, submenu?: SubMenuItem[]) => {
    if (href) return pathname === href;
    if (submenu) return submenu.some(item => pathname === item.href);
    return false;
  };

  const renderDesktopNavItem = (item: NavItem, idx: number) => {
    const isActive = isActiveLink(item.href, item.submenu);
    const hasSubmenu = item.submenu && item.submenu.length > 0;

    // Hover effect changed to a darker orange tint
    const commonClasses =
      'relative group flex items-center justify-center px-2 py-3 hover:bg-orange-200/50 transition-all duration-200';

    if (hasSubmenu) {
      return (
        <div key={idx} className={commonClasses}>
          <span
            className={`font-semibold text-sm whitespace-nowrap flex items-center gap-1 cursor-pointer ${isActive ? 'text-orange-700 underline underline-offset-4' : 'text-slate-800'
              }`}
          >
            {item.label}
            <ChevronDown className="w-3 h-3 transition-transform group-hover:rotate-180" />
          </span>

          <div className="absolute top-full left-0 mt-1 bg-white shadow-xl rounded-lg py-2 min-w-[220px] z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-orange-100">
            {item.submenu!.map((subItem, subIdx) => (
              <Link
                key={subIdx}
                href={subItem.href}
                className={`block px-4 py-2 text-sm hover:bg-orange-50 transition-colors ${pathname === subItem.href ? 'bg-orange-100 text-orange-900 font-semibold' : 'text-gray-700'
                  }`}
              >
                {subItem.label}
              </Link>
            ))}
          </div>
        </div>
      );
    }

    return (
      <div key={idx} className={commonClasses}>
        <span
          className={`font-semibold text-sm whitespace-nowrap ${isActive ? 'text-orange-700 underline underline-offset-4' : 'text-slate-800'
            }`}
        >
          {item.external ? (
            <a href={item.href} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap">
              {item.label}
            </a>
          ) : (
            <Link href={item.href!} className="whitespace-nowrap">
              {item.label}
            </Link>
          )}
        </span>

        {item.tooltip && (
          <div className="absolute top-full right-0 mt-1 bg-white shadow-xl rounded-lg p-4 w-72 z-50 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-orange-100 pointer-events-none">
            <p className="text-sm font-semibold text-orange-900 mb-1">{item.tooltip.title}</p>
            <p className="text-xs text-gray-600 leading-relaxed">{item.tooltip.description}</p>
          </div>
        )}
      </div>
    );
  };

  const renderMobileNavItem = (item: NavItem, idx: number) => {
    const hasSubmenu = item.submenu && item.submenu.length > 0;
    const isExpanded = openDropdown === item.label;

    if (hasSubmenu) {
      return (
        <div key={idx} className="border-b border-orange-200 last:border-b-0">
          <button
            onClick={() => setOpenDropdown(isExpanded ? null : item.label)}
            className="w-full px-5 py-4 text-lg font-medium text-slate-800 flex items-center justify-between hover:bg-orange-200 transition-colors"
          >
            <span>{item.label}</span>
            <ChevronDown className={`w-5 h-5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
          </button>

          {isExpanded && (
            <div className="bg-orange-100/50 py-2">
              {item.submenu!.map((subItem, subIdx) => (
                <Link
                  key={subIdx}
                  href={subItem.href}
                  onClick={() => {
                    setMenuOpen(false);
                    setOpenDropdown(null);
                  }}
                  className={`block px-8 py-3 text-base hover:bg-orange-200 transition-colors ${pathname === subItem.href ? 'text-orange-700 font-bold' : 'text-slate-700'
                    }`}
                >
                  {subItem.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      );
    }

    return (
      <div key={idx} className="border-b border-orange-200 last:border-b-0">
        {item.external ? (
          <a
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            className="block px-5 py-4 text-lg font-medium text-slate-800 hover:bg-orange-200 transition-colors"
          >
            {item.label}
          </a>
        ) : (
          <Link
            href={item.href!}
            onClick={() => setMenuOpen(false)}
            className={`block px-5 py-4 text-lg font-medium hover:bg-orange-200 transition-colors ${pathname === item.href ? 'text-orange-700 font-bold' : 'text-slate-800'
              }`}
          >
            {item.label}
          </Link>
        )}
      </div>
    );
  };

  return (
    // MAIN NAVBAR BACKGROUND COLOR: Light Orange / Peach
    <nav className="bg-[#fafaf9] text-slate-800 shadow-md w-full z-50 border-b border-orange-100">
      <div className="max-w-screen-2xl mx-auto px-4 py-2">

        {/* Mobile Header */}
        <div className="flex justify-between items-center lg:hidden">
          <span className="text-xl font-semibold text-orange-900">Menu</span>
          <button onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu" className="text-orange-900">
            <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2"
                d={menuOpen ? "M6 18L18 6M6 6l12 12" : "M4 6h16M4 12h16M4 18h16"} />
            </svg>
          </button>
        </div>

        <div className={`${menuOpen ? 'block' : 'hidden'} lg:flex lg:items-center`}>

          {/* Mobile Menu */}
          <div className="lg:hidden w-full mt-3">
            <div className="flex flex-col border-t border-orange-200 pt-3">
              {visibleNavItems.map((item, idx) => renderMobileNavItem(item, idx))}
              <div className="px-5 py-4"><UserMenu onNavigate={() => setMenuOpen(false)} /></div>
            </div>
          </div>

          {/* Desktop Menu */}
          <div className="hidden lg:flex lg:items-center lg:justify-between lg:flex-wrap w-full gap-1">
            {visibleNavItems.map((item, idx) => renderDesktopNavItem(item, idx))}
            <UserMenu />
          </div>

        </div>
      </div>
    </nav>
  );
}
