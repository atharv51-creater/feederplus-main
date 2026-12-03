import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Navbar } from "./components/Navbar";
import { RoleDock } from "./components/RoleDock";
import { TransitProvider } from "./context/TransitContext";
import { DispatcherView } from "./pages/DispatcherView";
import { DriverView } from "./pages/DriverView";
import { RiderView } from "./pages/RiderView";

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <TransitProvider>
        <div className="min-h-screen bg-[#F8F9FA] text-[#202124] flex flex-col">
          <Navbar />
          <div className="flex-1">
            <Routes>
              <Route path="/" element={<Navigate to="/dispatcher" replace />} />
              <Route path="/dispatcher" element={<DispatcherView />} />
              <Route path="/driver" element={<DriverView />} />
              <Route path="/rider" element={<RiderView />} />
              <Route path="*" element={<Navigate to="/dispatcher" replace />} />
            </Routes>
          </div>
          <RoleDock />
        </div>
      </TransitProvider>
    </BrowserRouter>
  );
};

export default App;
