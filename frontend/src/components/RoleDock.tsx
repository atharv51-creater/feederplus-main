import React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, Navigation, Users } from "lucide-react";
import { useTransit } from "../context/TransitContext";
import { Dock, DockIcon, DockItem, DockLabel } from "./ui/dock";

export const RoleDock: React.FC = () => {
  const { activeStationId } = useTransit();
  const location = useLocation();
  const navigate = useNavigate();

  const items = [
    {
      title: "Dispatcher",
      to: "/dispatcher",
      icon: LayoutDashboard,
      active: location.pathname === "/" || location.pathname.startsWith("/dispatcher"),
    },
    {
      title: "Driver",
      to: "/driver",
      icon: Navigation,
      active: location.pathname.startsWith("/driver"),
    },
    {
      title: "Rider",
      to: `/rider?station=${encodeURIComponent(activeStationId)}`,
      icon: Users,
      active: location.pathname.startsWith("/rider"),
    },
  ];

  return (
    <nav aria-label="Role view switcher" className="justify-self-center flex items-center">
      <Dock align="top" panelHeight={44} magnification={52} distance={110}>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <DockItem
              key={item.title}
              onClick={() => navigate(item.to)}
              ariaLabel={item.title}
              ariaCurrent={item.active ? "page" : undefined}
              className={`aspect-square rounded-full transition-colors ${
                item.active
                  ? "bg-[#1A73E8] text-white shadow-xs ring-2 ring-[#1A73E8]/25"
                  : "bg-white text-[#5F6368] hover:text-[#202124] border border-[#E0E3E7]/80"
              }`}
            >
              <DockLabel placement="bottom">{item.title}</DockLabel>
              <DockIcon>
                <Icon className="h-full w-full" />
              </DockIcon>
              {item.active && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#1A73E8]"
                />
              )}
            </DockItem>
          );
        })}
      </Dock>
    </nav>
  );
};
