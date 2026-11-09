import React from "react";
import Navbar from "./Navbar";
import Footer from "./Footer";
import DemoModal from "../components/DemoModal";
import "../marketing.css";

/** Shared chrome for every public marketing page — Navbar, Footer and the
 * demo-request modal, with its open/close state owned here so any page can
 * trigger it. `children` is a render-prop that receives `openDemo(moduleKeys)`
 * so a page can pre-select itself in the demo form (e.g. the Car Wash page
 * should open the modal with Car Wash already checked, not a blank picker). */
export default function MarketingLayout({ children }) {
  const [showDemo, setShowDemo] = React.useState(false);
  const [demoModules, setDemoModules] = React.useState([]);

  const openDemo = (moduleKeys = []) => {
    setDemoModules(moduleKeys);
    setShowDemo(true);
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-white text-slate-900">
      <Navbar onOpenDemo={() => openDemo()} />
      <main>{typeof children === "function" ? children(openDemo) : children}</main>
      <Footer onOpenDemo={() => openDemo()} />
      <DemoModal isOpen={showDemo} onClose={() => setShowDemo(false)} initialModules={demoModules} />
    </div>
  );
}
