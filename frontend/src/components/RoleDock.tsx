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
      <Dock align="top" panelHeight={46} magnification={50} distance={105}>
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <DockItem
              key={item.title}
              onClick={() => navigate(item.to)}
              ariaLabel={item.title}
              ariaCurrent={item.active ? "page" : undefined}
              className={`aspect-square rounded-full transition-colors duration-200 ${
                item.active
                  ? "bg-gradient-to-b from-[#1A73E8] to-[#1557B0] text-white shadow-sm shadow-[#1A73E8]/30"
                  : "bg-[#F8F9FA] text-[#5F6368] hover:bg-[#E8F0FE] hover:text-[#1A73E8]"
              }`}
            >
              <DockLabel placement="bottom">{item.title}</DockLabel>
              <DockIcon>
                <Icon className="h-full w-full" />
              </DockIcon>
            </DockItem>
          );
        })}
      </Dock>
    </nav>
  );
};
